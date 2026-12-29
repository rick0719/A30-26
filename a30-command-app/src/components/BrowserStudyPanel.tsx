import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileText,
  GraduationCap,
  HelpCircle,
  Layers,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  Sparkles,
  Subtitles,
  Video,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import type {
  BrowserStudyExtract,
  StudyFlashcard,
  StudyQuizQuestion,
} from '../types/a30';

type StudySubTab = 'content' | 'videos' | 'materials' | 'practice';

interface BrowserStudyPanelProps {
  sessionId: string;
  sessionName: string;
  profileMode: 'isolated' | 'shared';
  hostOnline: boolean;
  torMode: boolean;
  currentUrl?: string;
  currentTitle?: string;
  studyData: BrowserStudyExtract | null;
  flashcards: StudyFlashcard[];
  quizQuestions: StudyQuizQuestion[];
  professorBusy: boolean;
  onUpdateStudyData: (next: BrowserStudyExtract | null) => void;
  onUpdateFlashcards: (next: StudyFlashcard[]) => void;
  onUpdateQuizQuestions: (next: StudyQuizQuestion[]) => void;
  onSwitchToLiveBrowser: () => void;
  onOpenUrlInBrowser: (url: string) => void;
  onAskProfessor: (prompt: string, overrideStudy?: BrowserStudyExtract | null) => void;
}

export const BrowserStudyPanel: React.FC<BrowserStudyPanelProps> = ({
  sessionId,
  sessionName,
  profileMode,
  hostOnline,
  torMode,
  currentUrl,
  currentTitle,
  studyData,
  flashcards,
  quizQuestions,
  professorBusy,
  onUpdateStudyData,
  onUpdateFlashcards,
  onUpdateQuizQuestions,
  onSwitchToLiveBrowser,
  onOpenUrlInBrowser,
  onAskProfessor,
}) => {
  const [subTab, setSubTab] = useState<StudySubTab>('content');
  const [extracting, setExtracting] = useState(false);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [busyVideoIdx, setBusyVideoIdx] = useState<number | null>(null);
  const [busyMaterialIdx, setBusyMaterialIdx] = useState<number | null>(null);
  const [manualNotesOpen, setManualNotesOpen] = useState(false);
  const [cardIndex, setCardIndex] = useState(0);
  const [cardFlipped, setCardFlipped] = useState(false);

  const safeCardIndex =
    flashcards.length > 0 ? Math.min(cardIndex, flashcards.length - 1) : 0;
  const activeCard = flashcards[safeCardIndex] || null;

  const quizStats = useMemo(() => {
    const answered = quizQuestions.filter((q) => typeof q.selectedIndex === 'number');
    const correct = answered.filter((q) => q.selectedIndex === q.correctIndex);
    return {
      total: quizQuestions.length,
      answered: answered.length,
      correct: correct.length,
    };
  }, [quizQuestions]);

  const handleExtractFromPage = async (askAfter?: string) => {
    if (!hostOnline || extracting) return;
    setExtracting(true);
    setStatusError(null);
    setStatusNote(null);
    try {
      const res = await api.extractBrowserStudy({
        profileId: sessionId,
        profileMode,
        torMode,
      });
      if (!res.ok || !res.study) {
        setStatusError(res.error || 'Não foi possível extrair o conteúdo desta página.');
        return;
      }
      const merged: BrowserStudyExtract = {
        ...res.study,
        notes: studyData?.notes || res.study.notes || '',
      };
      onUpdateStudyData(merged);
      setStatusNote(
        `Aula extraída: ${merged.wordCount} palavras · ${merged.videos.length} vídeo(s) · ${merged.materials.length} material(is).`
      );
      if (askAfter) {
        onAskProfessor(askAfter, merged);
      }
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Falha ao extrair aula.');
    } finally {
      setExtracting(false);
    }
  };

  const handleFetchVideoTranscript = async (idx: number, videoUrl: string, title: string) => {
    if (!hostOnline || busyVideoIdx !== null) return;
    setBusyVideoIdx(idx);
    setStatusError(null);
    setStatusNote(null);
    try {
      const res = await api.transcribeStudyVideo({ videoUrl, title });
      if (!res.ok || !res.transcript) {
        setStatusError(res.error || 'Legenda indisponível automaticamente para este vídeo.');
        return;
      }
      if (studyData) {
        const nextVideos = studyData.videos.map((v, i) =>
          i === idx ? { ...v, transcriptText: res.transcript } : v
        );
        const nextCaptions = [studyData.captionsText, `[${title}]\n${res.transcript}`]
          .filter(Boolean)
          .join('\n\n')
          .slice(0, 16000);
        const updated: BrowserStudyExtract = {
          ...studyData,
          videos: nextVideos,
          captionsText: nextCaptions,
        };
        onUpdateStudyData(updated);
      }
      setStatusNote(`Legenda extraída (${res.source || 'yt-dlp'}) e adicionada ao contexto do Professor IA.`);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Falha ao buscar legendas do vídeo.');
    } finally {
      setBusyVideoIdx(null);
    }
  };

  const handleExtractPdfMaterial = async (idx: number, pdfUrl: string, title: string) => {
    if (!hostOnline || busyMaterialIdx !== null) return;
    setBusyMaterialIdx(idx);
    setStatusError(null);
    setStatusNote(null);
    try {
      const res = await api.extractStudyPdfText({
        url: pdfUrl,
        profileId: sessionId,
        profileMode,
      });
      if (!res.ok || !res.text) {
        setStatusError(res.error || 'Não foi possível ler o texto deste PDF automaticamente.');
        return;
      }
      const base: BrowserStudyExtract = studyData || {
        url: currentUrl || pdfUrl,
        title: currentTitle || title,
        extractedAt: Date.now(),
        wordCount: 0,
        headings: [],
        fullText: '',
        videos: [],
        captionsText: '',
        materials: [],
        iframeCount: 0,
        notes: '',
      };
      const pdfBlock = `[PDF: ${title}${res.pages ? ` · ${res.pages} págs.` : ''}]\n${res.text}`;
      const nextNotes = [base.notes, pdfBlock].filter(Boolean).join('\n\n').slice(0, 16000);
      onUpdateStudyData({ ...base, notes: nextNotes });
      setStatusNote(`Texto de "${title}" carregado para o Professor IA explicar.`);
      setSubTab('content');
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'Falha ao ler PDF.');
    } finally {
      setBusyMaterialIdx(null);
    }
  };

  const handleUpdateNotes = (value: string) => {
    const base: BrowserStudyExtract = studyData || {
      url: currentUrl || '',
      title: currentTitle || 'Caderno da Sessão',
      extractedAt: Date.now(),
      wordCount: 0,
      headings: [],
      fullText: '',
      videos: [],
      captionsText: '',
      materials: [],
      iframeCount: 0,
    };
    onUpdateStudyData({
      ...base,
      notes: value,
    });
  };

  return (
    <div className="flex-1 flex flex-col bg-[#04070A] overflow-hidden min-w-0 max-w-full">
      {/* Study Header & Primary Extraction Bar */}
      <div className="p-3 sm:p-4 border-b border-emerald-500/15 bg-[#05080C] space-y-3 min-w-0">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-medium text-emerald-400">
              <GraduationCap className="w-4 h-4 shrink-0" />
              <span className="truncate">Espaço de Estudos · {sessionName}</span>
            </div>
            <h3 className="text-base font-semibold text-slate-100 truncate">
              {studyData?.title || currentTitle || 'Nenhuma aula extraída ainda'}
            </h3>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-400 tabular-nums">
              <span>{studyData ? `${studyData.wordCount} palavras` : 'Sessão pronta'}</span>
              <span aria-hidden="true">·</span>
              <span>{studyData ? `${studyData.videos.length} vídeo(s)` : 'Vídeos e legendas'}</span>
              <span aria-hidden="true">·</span>
              <span>{studyData ? `${studyData.materials.length} material(is)` : 'PDFs e slides'}</span>
              {studyData?.extractedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>
                    Atualizado às {new Date(studyData.extractedAt).toLocaleTimeString('pt-BR')}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onSwitchToLiveBrowser}
              className="min-h-[40px] px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-500/40 text-xs font-medium text-slate-200 flex items-center gap-1.5 whitespace-nowrap"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Ver Tela do Portal</span>
            </button>
            <button
              type="button"
              onClick={() => void handleExtractFromPage()}
              disabled={!hostOnline || extracting}
              className="min-h-[40px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-2 whitespace-nowrap"
            >
              {extracting ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <RefreshCw className="w-3.5 h-3.5" />
              )}
              <span>{extracting ? 'Extraindo aula...' : 'Extrair Aula da Página'}</span>
            </button>
          </div>
        </div>

        {/* Segmented Sub-Navigation */}
        <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
          <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-[#04070A] border border-emerald-500/20 max-w-full">
            <button
              type="button"
              onClick={() => setSubTab('content')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 ${
                subTab === 'content'
                  ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>Conteúdo & Transcrição</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('videos')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                subTab === 'videos'
                  ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Video className="w-3.5 h-3.5" />
              <span>Vídeos ({studyData?.videos.length || 0})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('materials')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                subTab === 'materials'
                  ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <FileText className="w-3.5 h-3.5" />
              <span>PDFs & Links ({studyData?.materials.length || 0})</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('practice')}
              className={`min-h-[36px] px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap flex items-center gap-1.5 tabular-nums ${
                subTab === 'practice'
                  ? 'bg-emerald-500/15 text-emerald-200 border border-emerald-500/30'
                  : 'text-slate-400 hover:text-slate-200 border border-transparent'
              }`}
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Flashcards & Simulado ({flashcards.length + quizQuestions.length})</span>
            </button>
          </div>
        </div>

        {statusError && (
          <div className="px-3 py-2 rounded-lg border border-red-500/40 bg-red-950/30 text-xs text-red-200 flex items-center gap-2">
            <XCircle className="w-4 h-4 shrink-0 text-red-400" />
            <span>{statusError}</span>
          </div>
        )}
        {statusNote && (
          <div className="px-3 py-2 rounded-lg border border-emerald-500/35 bg-emerald-950/25 text-xs text-emerald-200 flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span>{statusNote}</span>
          </div>
        )}
      </div>

      {/* Main Study Canvas */}
      <div className="flex-1 overflow-y-auto p-4 space-y-4">
        {subTab === 'content' && (
          <>
            {!studyData ? (
              <div className="p-6 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 space-y-4">
                <div className="space-y-2">
                  <h4 className="text-sm font-semibold text-slate-100">
                    Como estudar sua matéria aqui dentro
                  </h4>
                  <p className="text-xs text-slate-300 leading-relaxed max-w-2xl">
                    1. Abra o portal da faculdade (ex.: Cruzeiro do Sul) na aba{' '}
                    <strong className="text-slate-100">Stream Hospedeiro</strong> e entre na aula desejada com seu login salvo.
                    <br />
                    2. Volte aqui em <strong className="text-slate-100">Estudos</strong> e toque em{' '}
                    <strong className="text-emerald-300">Extrair Aula da Página</strong> para capturar textos, tópicos, legendas de vídeo e links de PDFs mantendo seus cookies.
                    <br />
                    3. Use o <strong className="text-slate-100">Professor IA</strong> ao lado para explicações passo a passo, resumos, flashcards e simulados.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={!hostOnline || extracting}
                    onClick={() =>
                      void handleExtractFromPage(
                        'Extraí esta aula. Explique o conteúdo principal passo a passo como um professor particular, destacando o que mais cai em prova.'
                      )
                    }
                    className="min-h-[42px] px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-2"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Extrair & Explicar Agora</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualNotesOpen((v) => !v)}
                    className="min-h-[42px] px-4 py-2 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-500/40 text-xs font-medium text-slate-200"
                  >
                    {manualNotesOpen ? 'Ocultar Colar Texto' : 'Colar Texto / Transcrição Manual'}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {/* Quick Professor Actions */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() =>
                      onAskProfessor(
                        'Explique esta aula passo a passo como um professor universitário paciente, usando exemplos práticos e linguagem clara.'
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <GraduationCap className="w-3.5 h-3.5" />
                    <span>Explicar como Professor</span>
                  </button>
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() =>
                      onAskProfessor(
                        'Crie um resumo objetivo com os conceitos-chave e possíveis pegadinhas de prova desta matéria.'
                      )
                    }
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-500/40 disabled:opacity-45 text-slate-200 text-xs font-medium"
                  >
                    Resumo de Prova
                  </button>
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() => {
                      setSubTab('practice');
                      onAskProfessor(
                        'Com base nesta aula, gere 5 flashcards de revisão ativa no bloco [FLASHCARDS] e explique brevemente o foco de estudo.'
                      );
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-sky-500/40 disabled:opacity-45 text-slate-200 text-xs font-medium"
                  >
                    Gerar 5 Flashcards
                  </button>
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() => {
                      setSubTab('practice');
                      onAskProfessor(
                        'Com base nesta aula, crie um simulado com 4 questões de múltipla escolha no bloco [QUIZ] para testar meu aprendizado.'
                      );
                    }}
                    className="min-h-[40px] px-3.5 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-sky-500/40 disabled:opacity-45 text-slate-200 text-xs font-medium"
                  >
                    Criar Simulado (4 questões)
                  </button>
                  <button
                    type="button"
                    onClick={() => setManualNotesOpen((v) => !v)}
                    className="min-h-[40px] px-3 py-2 rounded-lg border border-emerald-500/20 bg-[#080D12] hover:border-emerald-500/40 text-slate-300 text-xs"
                  >
                    {manualNotesOpen ? 'Ocultar Notas' : 'Adicionar Notas / Texto'}
                  </button>
                </div>

                {studyData.headings.length > 0 && (
                  <div className="p-3.5 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 space-y-2">
                    <div className="text-xs font-semibold text-slate-200">
                      Tópicos identificados na página
                    </div>
                    <ul className="space-y-1 text-xs text-slate-300">
                      {studyData.headings.slice(0, 10).map((h, i) => (
                        <li key={`${h}-${i}`} className="flex items-baseline gap-2">
                          <span className="font-mono text-[11px] text-emerald-400 tabular-nums">
                            {String(i + 1).padStart(2, '0')}.
                          </span>
                          <span>{h}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {studyData.captionsText && (
                  <div className="p-3.5 rounded-xl border border-sky-500/30 bg-[#080D12]/95 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-sky-300 flex items-center gap-1.5">
                        <Subtitles className="w-3.5 h-3.5" />
                        <span>Legendas & Transcrições Capturadas</span>
                      </span>
                      <button
                        type="button"
                        disabled={professorBusy}
                        onClick={() =>
                          onAskProfessor(
                            'Explique a aula usando principalmente a transcrição das legendas do vídeo extraídas e dê exemplos práticos.'
                          )
                        }
                        className="text-[11px] font-medium text-sky-300 hover:underline"
                      >
                        Explicar transcrição
                      </button>
                    </div>
                    <div className="text-xs text-slate-300 leading-relaxed max-h-48 overflow-y-auto whitespace-pre-wrap">
                      {studyData.captionsText}
                    </div>
                  </div>
                )}

                <div className="p-3.5 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 space-y-2 min-w-0">
                  <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
                    <span className="text-xs font-semibold text-slate-200">
                      Texto da Aula ({studyData.wordCount} palavras)
                    </span>
                    <span className="text-[11px] font-mono text-slate-500 truncate max-w-full sm:max-w-[220px]">
                      {studyData.url}
                    </span>
                  </div>
                  <div className="text-xs text-slate-300 leading-relaxed max-h-64 overflow-y-auto whitespace-pre-wrap break-words">
                    {studyData.fullText ||
                      'Nenhum texto longo detectado (a aula pode estar dentro de um vídeo ou iframe protegido — veja a aba Vídeos ou cole a transcrição abaixo).'}
                  </div>
                </div>
              </div>
            )}

            {(manualNotesOpen || Boolean(studyData?.notes)) && (
              <div className="p-3.5 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-200">
                    Texto complementar / Anotações / Transcrição colada
                  </span>
                  {studyData?.notes && (
                    <button
                      type="button"
                      disabled={professorBusy}
                      onClick={() =>
                        onAskProfessor(
                          'Leia o texto complementar e minhas anotações coladas no caderno e me explique tudo em detalhes.'
                        )
                      }
                      className="text-[11px] font-medium text-emerald-400 hover:underline"
                    >
                      Enviar para Professor IA
                    </button>
                  )}
                </div>
                <textarea
                  value={studyData?.notes || ''}
                  onChange={(e) => handleUpdateNotes(e.target.value)}
                  rows={5}
                  placeholder="Cole aqui texto de PDF, transcrição de vídeo ou anotações da matéria para o Professor IA estudar junto com você..."
                  className="w-full p-3 rounded-lg bg-[#04070A] border border-emerald-500/20 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400"
                />
              </div>
            )}
          </>
        )}

        {subTab === 'videos' && (
          <div className="space-y-3">
            {!studyData || studyData.videos.length === 0 ? (
              <div className="p-6 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 text-center space-y-3">
                <Video className="w-7 h-7 text-slate-500 mx-auto" />
                <div className="space-y-1">
                  <p className="text-sm font-medium text-slate-200">
                    Nenhum vídeo detectado ainda
                  </p>
                  <p className="text-xs text-slate-400 max-w-md mx-auto">
                    Abra a página da videoaula no navegador, dê play ou ative as legendas (CC) se houver, e clique em &quot;Extrair Aula da Página&quot;.
                  </p>
                </div>
              </div>
            ) : (
              studyData.videos.map((v, idx) => (
                <div
                  key={`${v.src}-${idx}`}
                  className="p-4 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 space-y-2.5"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 space-y-0.5">
                      <div className="text-xs font-semibold text-slate-100 truncate">
                        {v.title}
                      </div>
                      <div className="text-[11px] text-slate-400 flex flex-wrap items-center gap-1.5">
                        <span>{v.platform}</span>
                        <span aria-hidden="true">·</span>
                        <span>{v.kind === 'video' ? 'Player HTML5' : 'Iframe incorporado'}</span>
                        <span aria-hidden="true">·</span>
                        <span>{v.tracks.length} faixa(s) de legenda</span>
                      </div>
                    </div>
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {/^https?:\/\//i.test(v.src) && (
                        <button
                          type="button"
                          disabled={!hostOnline || busyVideoIdx !== null}
                          onClick={() => void handleFetchVideoTranscript(idx, v.src, v.title)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-sky-500/40 bg-sky-500/10 hover:bg-sky-500/20 disabled:opacity-45 text-[11px] font-medium text-sky-200 flex items-center gap-1.5"
                        >
                          {busyVideoIdx === idx ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Subtitles className="w-3 h-3" />
                          )}
                          <span>Buscar Legendas (yt-dlp)</span>
                        </button>
                      )}
                      {v.transcriptText && (
                        <button
                          type="button"
                          disabled={professorBusy}
                          onClick={() =>
                            onAskProfessor(
                              `Explique o conteúdo deste vídeo ("${v.title}") com base na transcrição extraída e destaque os conceitos essenciais.`
                            )
                          }
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[11px] font-semibold text-white"
                        >
                          Explicar Vídeo
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 break-all">{v.src}</div>
                  {v.transcriptText ? (
                    <div className="p-3 rounded-lg bg-[#04070A] border border-emerald-500/15 text-xs text-slate-300 max-h-40 overflow-y-auto leading-relaxed">
                      {v.transcriptText}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-400">
                      Sem legenda capturada automaticamente ainda. Caso o portal exija autenticação ou DRM no player, ative as legendas (CC) na tela ou cole o resumo/transcrição na aba &quot;Conteúdo & Transcrição&quot;.
                    </p>
                  )}
                </div>
              ))
            )}
          </div>
        )}

        {subTab === 'materials' && (
          <div className="space-y-2.5">
            {!studyData || studyData.materials.length === 0 ? (
              <div className="p-6 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 text-center space-y-2">
                <FileText className="w-7 h-7 text-slate-500 mx-auto" />
                <p className="text-sm font-medium text-slate-200">
                  Nenhum PDF ou material complementar detectado nesta página
                </p>
                <p className="text-xs text-slate-400">
                  Navegue até a pasta de materiais/bibliografia da disciplina e clique em &quot;Extrair Aula da Página&quot;.
                </p>
              </div>
            ) : (
              studyData.materials.map((mat, idx) => (
                <div
                  key={`${mat.url}-${idx}`}
                  className="p-3.5 rounded-xl border border-emerald-500/15 bg-[#080D12]/95 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="text-xs font-semibold text-slate-100 truncate">
                      {mat.title}
                    </div>
                    <div className="text-[11px] text-slate-400 flex items-center gap-2 min-w-0">
                      <span className="uppercase font-mono text-emerald-400 shrink-0">{mat.kind}</span>
                      <span aria-hidden="true" className="shrink-0">·</span>
                      <span className="font-mono truncate min-w-0">{mat.url}</span>
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2 shrink-0 max-w-full">
                    {mat.kind === 'pdf' && (
                      <button
                        type="button"
                        disabled={!hostOnline || busyMaterialIdx !== null}
                        onClick={() => void handleExtractPdfMaterial(idx, mat.url, mat.title)}
                        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-[11px] font-semibold text-white flex items-center gap-1.5"
                      >
                        {busyMaterialIdx === idx ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <FileText className="w-3 h-3" />
                        )}
                        <span>Ler Texto do PDF</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => onOpenUrlInBrowser(mat.url)}
                      className="min-h-[36px] px-3 py-1.5 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-500/40 text-[11px] font-medium text-slate-200 flex items-center gap-1.5"
                    >
                      <ExternalLink className="w-3 h-3" />
                      <span>Abrir no Navegador</span>
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        )}

        {subTab === 'practice' && (
          <div className="space-y-5">
            {/* Flashcards Deck */}
            <div className="p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Flashcards de Revisão Ativa
                  </h4>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {flashcards.length > 0
                      ? `Cartão ${safeCardIndex + 1} de ${flashcards.length} · ${
                          flashcards.filter((c) => c.mastered).length
                        } dominado(s)`
                      : 'Peça ao Professor IA para gerar flashcards desta aula'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() =>
                      onAskProfessor(
                        'Crie 5 flashcards objetivos sobre os conceitos mais importantes desta aula usando o bloco [FLASHCARDS].'
                      )
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white text-xs font-semibold"
                  >
                    Gerar Flashcards
                  </button>
                  {flashcards.length > 0 && (
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateFlashcards([]);
                        setCardIndex(0);
                        setCardFlipped(false);
                      }}
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-emerald-500/20 text-xs text-slate-300 hover:border-emerald-500/40"
                    >
                      Limpar
                    </button>
                  )}
                </div>
              </div>

              {activeCard ? (
                <div className="space-y-3">
                  <button
                    type="button"
                    onClick={() => setCardFlipped((v) => !v)}
                    className="w-full min-h-[140px] p-5 rounded-xl border border-emerald-500/20 bg-[#05080C] hover:border-emerald-500/50 text-left flex flex-col justify-between gap-3 transition-colors"
                  >
                    <div className="flex items-center justify-between text-[11px] font-medium text-slate-400">
                      <span>{cardFlipped ? 'Resposta / Explicação' : 'Pergunta / Conceito'}</span>
                      <span className="text-emerald-400">Toque para virar</span>
                    </div>
                    <p className="text-sm text-slate-100 leading-relaxed whitespace-pre-wrap">
                      {cardFlipped ? activeCard.back : activeCard.front}
                    </p>
                  </button>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setCardFlipped(false);
                          setCardIndex((i) =>
                            i <= 0 ? flashcards.length - 1 : i - 1
                          );
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-500/40 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" />
                        <span>Anterior</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCardFlipped(false);
                          setCardIndex((i) => (i + 1) % flashcards.length);
                        }}
                        className="min-h-[36px] px-3 rounded-lg border border-emerald-500/20 bg-[#05080C] hover:border-emerald-500/40 text-xs text-slate-200 flex items-center gap-1"
                      >
                        <span>Próximo</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateFlashcards(
                          flashcards.map((c, idx) =>
                            idx === safeCardIndex ? { ...c, mastered: !c.mastered } : c
                          )
                        );
                      }}
                      className={`min-h-[36px] px-3 rounded-lg border text-xs font-medium flex items-center gap-1.5 ${
                        activeCard.mastered
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-emerald-500/20 bg-[#05080C] text-slate-300'
                      }`}
                    >
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{activeCard.mastered ? 'Dominado' : 'Marcar como dominado'}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="p-4 rounded-lg border border-dashed border-emerald-500/20 text-xs text-slate-400">
                  Nenhum flashcard na sessão ainda. Clique em &quot;Gerar Flashcards&quot; acima após extrair a aula.
                </div>
              )}
            </div>

            {/* Interactive Quiz */}
            <div className="p-4 rounded-xl border border-emerald-500/20 bg-[#080D12]/95 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-sm font-semibold text-slate-100">
                    Simulado Interativo (Quiz)
                  </h4>
                  <p className="text-xs text-slate-400 tabular-nums">
                    {quizStats.total > 0
                      ? `Respondidas: ${quizStats.answered}/${quizStats.total} · Acertos: ${quizStats.correct}`
                      : 'Teste seu conhecimento com questões no estilo de prova'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={professorBusy}
                    onClick={() =>
                      onAskProfessor(
                        'Crie um simulado com 4 questões de múltipla escolha sobre esta aula no bloco [QUIZ], com gabarito explicado.'
                      )
                    }
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-sky-600 hover:bg-sky-500 disabled:opacity-45 text-white text-xs font-semibold flex items-center gap-1.5"
                  >
                    <HelpCircle className="w-3.5 h-3.5" />
                    <span>Novo Simulado</span>
                  </button>
                  {quizQuestions.length > 0 && (
                    <button
                      type="button"
                      onClick={() =>
                        onUpdateQuizQuestions(
                          quizQuestions.map((q) => ({ ...q, selectedIndex: undefined }))
                        )
                      }
                      className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-emerald-500/20 text-xs text-slate-300 flex items-center gap-1 hover:border-emerald-500/40"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>Refazer</span>
                    </button>
                  )}
                </div>
              </div>

              {quizQuestions.length > 0 ? (
                <div className="space-y-3">
                  {quizQuestions.map((q, qIdx) => {
                    const answered = typeof q.selectedIndex === 'number';
                    const isCorrect = answered && q.selectedIndex === q.correctIndex;
                    return (
                      <div
                        key={q.id}
                        className="p-3.5 rounded-xl border border-emerald-500/15 bg-[#05080C] space-y-2.5"
                      >
                        <div className="text-xs font-semibold text-slate-100 leading-relaxed">
                          <span className="font-mono text-emerald-400 mr-1.5 tabular-nums">
                            {qIdx + 1}.
                          </span>
                          {q.question}
                        </div>
                        <div className="space-y-1.5">
                          {q.options.map((opt, oIdx) => {
                            const selected = q.selectedIndex === oIdx;
                            const rightOption = oIdx === q.correctIndex;
                            let btnCls =
                              'border-emerald-500/15 bg-[#080D12] text-slate-300 hover:border-emerald-500/35';
                            if (answered) {
                              if (rightOption) {
                                btnCls =
                                  'border-emerald-500/60 bg-emerald-500/15 text-emerald-100';
                              } else if (selected && !rightOption) {
                                btnCls = 'border-red-500/60 bg-red-500/15 text-red-100';
                              }
                            }
                            return (
                              <button
                                key={`${q.id}-opt-${oIdx}`}
                                type="button"
                                onClick={() =>
                                  onUpdateQuizQuestions(
                                    quizQuestions.map((item, i) =>
                                      i === qIdx ? { ...item, selectedIndex: oIdx } : item
                                    )
                                  )
                                }
                                className={`w-full min-h-[40px] px-3 py-2 rounded-lg border text-left text-xs transition-colors ${btnCls}`}
                              >
                                <span className="font-mono mr-2 text-slate-400">
                                  {String.fromCharCode(65 + oIdx)})
                                </span>
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                        {answered && (
                          <div
                            className={`p-2.5 rounded-lg border text-xs leading-relaxed flex items-start gap-2 ${
                              isCorrect
                                ? 'border-emerald-500/35 bg-emerald-950/25 text-emerald-200'
                                : 'border-amber-500/35 bg-amber-950/25 text-amber-100'
                            }`}
                          >
                            {isCorrect ? (
                              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400 mt-0.5" />
                            ) : (
                              <XCircle className="w-4 h-4 shrink-0 text-amber-400 mt-0.5" />
                            )}
                            <div>
                              <span className="font-semibold">
                                {isCorrect
                                  ? 'Correto.'
                                  : `Resposta certa: ${String.fromCharCode(
                                      65 + q.correctIndex
                                    )}.`}
                              </span>{' '}
                              {q.explanation}
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="p-4 rounded-lg border border-dashed border-emerald-500/20 text-xs text-slate-400">
                  Nenhuma questão gerada ainda. Clique em &quot;Novo Simulado&quot; para praticar.
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
