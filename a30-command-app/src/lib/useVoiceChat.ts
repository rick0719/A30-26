import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './api';

const VOICE_PREF_KEY = 'a30_voice_enabled';
const VOICE_PREF_EVENT = 'a30-voice-pref';

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

function getSpeechRecognitionCtor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionCtor;
    webkitSpeechRecognition?: SpeechRecognitionCtor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' código omitido. ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/https?:\/\/\S+/g, ' link ')
    .replace(/[#*_~|>]/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\s+/g, ' ')
    .trim();
}

function readStoredVoiceEnabled(): boolean {
  try {
    return localStorage.getItem(VOICE_PREF_KEY) === '1';
  } catch {
    return false;
  }
}

export function useVoiceChat() {
  const [voiceEnabled, setVoiceEnabledState] = useState<boolean>(readStoredVoiceEnabled);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const [isRecording, setIsRecording] = useState(false);
  const [isTranscribing, setIsTranscribing] = useState(false);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const transcriptAccRef = useRef('');
  const maxRecordTimerRef = useRef<number | null>(null);
  const activeSpeakTokenRef = useRef(0);

  // Sync voiceEnabled state globally across all tabs/chats + pre-warm speechSynthesis voice list
  useEffect(() => {
    if (typeof window === 'undefined') return;

    const synth = 'speechSynthesis' in window ? window.speechSynthesis : null;
    const onVoices = () => {
      synth?.getVoices();
    };
    if (synth) {
      synth.getVoices();
      synth.addEventListener?.('voiceschanged', onVoices);
    }

    const onPrefSync = (ev: Event) => {
      const detail = (ev as CustomEvent<boolean>).detail;
      if (typeof detail === 'boolean') {
        setVoiceEnabledState(detail);
        if (!detail && synth) {
          activeSpeakTokenRef.current += 1;
          synth.cancel();
          setSpeakingId(null);
        }
      }
    };
    window.addEventListener(VOICE_PREF_EVENT, onPrefSync);

    return () => {
      synth?.removeEventListener?.('voiceschanged', onVoices);
      window.removeEventListener(VOICE_PREF_EVENT, onPrefSync);
    };
  }, []);

  const stopSpeaking = useCallback(() => {
    activeSpeakTokenRef.current += 1;
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingId(null);
  }, []);

  const toggleVoiceEnabled = useCallback(() => {
    setVoiceEnabledState((prev) => {
      const next = !prev;
      try {
        localStorage.setItem(VOICE_PREF_KEY, next ? '1' : '0');
      } catch {}
      window.dispatchEvent(new CustomEvent<boolean>(VOICE_PREF_EVENT, { detail: next }));
      if (!next) {
        stopSpeaking();
      }
      return next;
    });
  }, [stopSpeaking]);

  const speakMessage = useCallback(
    (id: string, rawText: string) => {
      if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
        setVoiceError('Síntese de voz não suportada neste navegador.');
        return;
      }

      if (speakingId === id) {
        stopSpeaking();
        return;
      }

      const cleaned = cleanTextForSpeech(rawText);
      if (!cleaned) return;

      stopSpeaking();
      setVoiceError(null);
      const token = activeSpeakTokenRef.current;
      setSpeakingId(id);

      // Split into manageable chunks so Android Chrome WebSpeech does not cut off long messages
      const sentences = cleaned.match(/[^.!?\n]+[.!?\n]*/g) || [cleaned];
      const chunks: string[] = [];
      let current = '';
      for (const s of sentences) {
        if ((current + ' ' + s).trim().length > 220 && current) {
          chunks.push(current.trim());
          current = s;
        } else {
          current = (current + ' ' + s).trim();
        }
      }
      if (current.trim()) chunks.push(current.trim());

      const voices = window.speechSynthesis.getVoices();
      const ptVoice =
        voices.find((v) => v.lang.toLowerCase().includes('pt-br')) ||
        voices.find((v) => v.lang.toLowerCase().startsWith('pt'));

      const speakNext = (index: number) => {
        if (activeSpeakTokenRef.current !== token || index >= chunks.length) {
          if (activeSpeakTokenRef.current === token) {
            setSpeakingId(null);
          }
          return;
        }
        const utter = new SpeechSynthesisUtterance(chunks[index]);
        utter.lang = 'pt-BR';
        utter.rate = 1.04;
        if (ptVoice) utter.voice = ptVoice;
        utter.onend = () => speakNext(index + 1);
        utter.onerror = () => {
          if (activeSpeakTokenRef.current === token) {
            setSpeakingId(null);
          }
        };
        window.speechSynthesis.speak(utter);
      };

      speakNext(0);
    },
    [speakingId, stopSpeaking]
  );

  const cleanupMediaStream = useCallback(() => {
    if (maxRecordTimerRef.current !== null) {
      window.clearTimeout(maxRecordTimerRef.current);
      maxRecordTimerRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    mediaRecorderRef.current = null;
  }, []);

  const stopRecording = useCallback(() => {
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {}
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {}
    }
  }, []);

  const startMediaRecorderFallback = useCallback(
    async (onTranscript: (text: string) => void) => {
      if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
        setVoiceError('Microfone não disponível neste navegador.');
        setIsRecording(false);
        return;
      }
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        mediaStreamRef.current = stream;
        const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : 'audio/ogg';
        const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
        mediaRecorderRef.current = recorder;
        chunksRef.current = [];
        setIsRecording(true);
        setLiveTranscript('Gravando áudio...');

        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
        };

        recorder.onstop = async () => {
          const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
          cleanupMediaStream();
          setIsRecording(false);
          setLiveTranscript('');

          if (blob.size < 400) return;
          setIsTranscribing(true);
          try {
            const dataUrl = await new Promise<string>((resolve, reject) => {
              const reader = new FileReader();
              reader.onloadend = () => resolve(String(reader.result || ''));
              reader.onerror = () => reject(new Error('Falha ao ler áudio gravado.'));
              reader.readAsDataURL(blob);
            });
            const b64 = dataUrl.split(',')[1] || '';
            if (!b64) throw new Error('Áudio vazio.');
            const res = await api.analyzeConnectorMedia({
              mediaType: 'audio',
              mediaBase64: b64,
              mediaMime: recorder.mimeType || 'audio/webm',
            });
            const text = (res.analysis || '').trim();
            if (!res.installedEngine && text.toLowerCase().includes('whisper')) {
              setVoiceError(text);
            } else if (text && text !== '(áudio sem fala detectável)') {
              onTranscript(text);
            } else {
              setVoiceError('Nenhuma fala detectada no áudio.');
            }
          } catch (err) {
            setVoiceError(err instanceof Error ? err.message : 'Falha ao transcrever áudio.');
          } finally {
            setIsTranscribing(false);
          }
        };

        recorder.start();
        maxRecordTimerRef.current = window.setTimeout(() => {
          if (recorder.state !== 'inactive') recorder.stop();
        }, 45_000);
      } catch (err) {
        cleanupMediaStream();
        setIsRecording(false);
        setLiveTranscript('');
        setVoiceError(
          err instanceof Error && err.name === 'NotAllowedError'
            ? 'Permissão do microfone negada no navegador.'
            : 'Não foi possível acessar o microfone.'
        );
      }
    },
    [cleanupMediaStream]
  );

  const toggleRecording = useCallback(
    (onTranscript: (text: string) => void) => {
      if (isTranscribing) return;
      if (isRecording) {
        stopRecording();
        return;
      }

      stopSpeaking();
      setVoiceError(null);
      setLiveTranscript('');
      transcriptAccRef.current = '';

      const RecCtor = getSpeechRecognitionCtor();
      if (!RecCtor) {
        void startMediaRecorderFallback(onTranscript);
        return;
      }

      try {
        const rec = new RecCtor();
        recognitionRef.current = rec;
        rec.lang = 'pt-BR';
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 1;

        let delivered = false;
        let fellBack = false;

        rec.onresult = (ev) => {
          let finalPart = '';
          let interimPart = '';
          for (let i = 0; i < ev.results.length; i++) {
            const res = ev.results[i];
            const piece = res[0]?.transcript || '';
            if (res.isFinal) finalPart += piece + ' ';
            else interimPart += piece;
          }
          const combined = (finalPart || interimPart).trim();
          transcriptAccRef.current = combined;
          setLiveTranscript(combined);
        };

        rec.onerror = (ev) => {
          recognitionRef.current = null;
          setIsRecording(false);
          if (ev.error === 'not-allowed') {
            setVoiceError('Permissão do microfone negada no navegador.');
            return;
          }
          // In some Android WebViews, Web Speech API fails with service-not-allowed/network; fall back to host Whisper
          if (ev.error === 'service-not-allowed' || ev.error === 'network' || ev.error === 'audio-capture') {
            fellBack = true;
            setLiveTranscript('');
            void startMediaRecorderFallback(onTranscript);
            return;
          }
          if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
            setVoiceError(`Erro no reconhecimento de voz: ${ev.error}`);
          }
        };

        rec.onend = () => {
          recognitionRef.current = null;
          if (fellBack) return;
          setIsRecording(false);
          const text = transcriptAccRef.current.trim();
          setLiveTranscript('');
          if (text && !delivered) {
            delivered = true;
            onTranscript(text);
          }
        };

        setIsRecording(true);
        rec.start();
      } catch {
        recognitionRef.current = null;
        void startMediaRecorderFallback(onTranscript);
      }
    },
    [isRecording, isTranscribing, startMediaRecorderFallback, stopRecording, stopSpeaking]
  );

  // Clean up on unmount
  useEffect(() => {
    return () => {
      try {
        recognitionRef.current?.abort();
      } catch {}
      cleanupMediaStream();
    };
  }, [cleanupMediaStream]);

  return {
    voiceEnabled,
    toggleVoiceEnabled,
    speakingId,
    speakMessage,
    stopSpeaking,
    isRecording,
    isTranscribing,
    liveTranscript,
    voiceError,
    clearVoiceError: () => setVoiceError(null),
    toggleRecording,
    stopRecording,
  };
}
