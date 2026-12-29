import React from 'react';
import { Loader2, Mic, Square, Volume2, VolumeX, X } from 'lucide-react';

interface VoiceToggleButtonProps {
  voiceEnabled: boolean;
  onToggle: () => void;
  compact?: boolean;
}

export const VoiceToggleButton: React.FC<VoiceToggleButtonProps> = ({
  voiceEnabled,
  onToggle,
  compact = false,
}) => (
  <button
    type="button"
    onClick={onToggle}
    title={
      voiceEnabled
        ? 'Voz automática ativada (clique para deixar sem voz)'
        : 'Sem voz automática (clique para a IA falar respostas)'
    }
    className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
      voiceEnabled
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : 'bg-[#080D12] border-emerald-500/20 text-slate-300 hover:text-emerald-100 hover:border-emerald-400/45'
    }`}
  >
    {voiceEnabled ? <Volume2 className="w-3.5 h-3.5 shrink-0" /> : <VolumeX className="w-3.5 h-3.5 shrink-0" />}
    <span>{voiceEnabled ? (compact ? 'Voz: On' : 'Com Voz') : compact ? 'Sem Voz' : 'Sem Voz'}</span>
  </button>
);

interface SpeakMessageButtonProps {
  isSpeaking: boolean;
  onClick: () => void;
  label?: string;
}

export const SpeakMessageButton: React.FC<SpeakMessageButtonProps> = ({
  isSpeaking,
  onClick,
  label,
}) => (
  <button
    type="button"
    onClick={onClick}
    title={isSpeaking ? 'Parar leitura em voz alta' : 'Ouvir mensagem em voz alta'}
    className={`min-h-[28px] px-2.5 py-1 rounded-md border text-[11px] font-medium flex items-center gap-1 transition-colors whitespace-nowrap shrink-0 ${
      isSpeaking
        ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
        : 'bg-[#080D12] border-emerald-500/20 text-slate-400 hover:text-emerald-200 hover:border-emerald-400/45'
    }`}
  >
    {isSpeaking ? (
      <>
        <Square className="w-3 h-3 fill-current shrink-0" />
        <span>Parar fala</span>
      </>
    ) : (
      <>
        <Volume2 className="w-3 h-3 shrink-0" />
        <span>{label || 'Ouvir'}</span>
      </>
    )}
  </button>
);

interface MicSendButtonProps {
  isRecording: boolean;
  isTranscribing: boolean;
  disabled?: boolean;
  onClick: () => void;
}

export const MicSendButton: React.FC<MicSendButtonProps> = ({
  isRecording,
  isTranscribing,
  disabled = false,
  onClick,
}) => (
  <button
    type="button"
    onClick={onClick}
    disabled={disabled || isTranscribing}
    aria-label={
      isTranscribing
        ? 'Transcrevendo áudio'
        : isRecording
          ? 'Parar gravação e enviar áudio'
          : 'Enviar mensagem por áudio'
    }
    title={
      isTranscribing
        ? 'Transcrevendo áudio...'
        : isRecording
          ? 'Toque para parar e enviar'
          : 'Enviar mensagem por áudio'
    }
    className={`min-h-[44px] min-w-[44px] px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors shrink-0 disabled:opacity-40 ${
      isRecording
        ? 'bg-rose-600 hover:bg-rose-500 border-rose-500 text-white animate-pulse'
        : isTranscribing
          ? 'bg-amber-500/20 border-amber-500/40 text-amber-200'
          : 'bg-[#080D12] hover:bg-emerald-500/10 border-emerald-500/25 hover:border-emerald-400/60 text-emerald-200'
    }`}
  >
    {isTranscribing ? (
      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
    ) : isRecording ? (
      <>
        <Square className="w-3.5 h-3.5 fill-current shrink-0" />
        <span className="hidden sm:inline">Parar</span>
      </>
    ) : (
      <Mic className="w-4 h-4 shrink-0" />
    )}
  </button>
);

interface VoiceStatusStripProps {
  isRecording: boolean;
  isTranscribing: boolean;
  liveTranscript: string;
  voiceError: string | null;
  onDismissError: () => void;
}

export const VoiceStatusStrip: React.FC<VoiceStatusStripProps> = ({
  isRecording,
  isTranscribing,
  liveTranscript,
  voiceError,
  onDismissError,
}) => {
  if (!isRecording && !isTranscribing && !voiceError) return null;

  return (
    <div className="space-y-1.5 mb-2">
      {(isRecording || isTranscribing) && (
        <div className="px-3 py-1.5 rounded-lg border border-emerald-500/30 bg-emerald-500/10 text-xs text-emerald-200 flex items-center gap-2">
          <Mic className={`w-3.5 h-3.5 shrink-0 ${isRecording ? 'text-rose-400 animate-pulse' : 'text-emerald-400'}`} />
          <span className="truncate">
            {isTranscribing
              ? 'Transcrevendo áudio no hospedeiro...'
              : liveTranscript || 'Ouvindo você falar... toque em Parar ao terminar.'}
          </span>
        </div>
      )}
      {voiceError && (
        <div className="px-3 py-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 text-xs text-rose-200 flex items-center justify-between gap-2">
          <span className="truncate">{voiceError}</span>
          <button
            type="button"
            onClick={onDismissError}
            className="text-rose-300 hover:text-white shrink-0"
            aria-label="Fechar aviso de voz"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
