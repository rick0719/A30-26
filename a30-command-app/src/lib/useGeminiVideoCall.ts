import { useCallback, useEffect, useRef, useState } from 'react';
import { getSessionToken } from './api';
import { DEFAULT_MOTION_STATE, RealtimeMotionTracker } from './realtimeMotionTracker';
import type {
  AvatarMirrorMode,
  LiveTranscriptTurn,
  MotionMirrorState,
  VideoCallConnectionState,
} from '../types/a30';

function float32ToPcm16Base64(input: Float32Array): string {
  const pcm = new Int16Array(input.length);
  for (let i = 0; i < input.length; i++) {
    const s = Math.max(-1, Math.min(1, input[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function base64Pcm16ToFloat32(base64: string): Float32Array {
  const bin = atob(base64);
  const len = bin.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const pcm = new Int16Array(bytes.buffer, 0, Math.floor(bytes.byteLength / 2));
  const out = new Float32Array(pcm.length);
  for (let i = 0; i < pcm.length; i++) {
    out[i] = pcm[i] / 32768;
  }
  return out;
}

function buildGeminiLiveWsUrl(params: {
  voice: string;
  proactive: boolean;
  thinking: 'minimal' | 'low' | 'medium';
}): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  const url = new URL(`${proto}//${window.location.host}/ws/gemini-live`);
  const token = getSessionToken();
  if (token) url.searchParams.set('session', token);
  url.searchParams.set('voice', params.voice);
  url.searchParams.set('proactive', params.proactive ? '1' : '0');
  url.searchParams.set('thinking', params.thinking);
  return url.toString();
}

export interface UseGeminiVideoCallReturn {
  connectionState: VideoCallConnectionState;
  cameraActive: boolean;
  micMuted: boolean;
  mirrorX: boolean;
  mirrorMode: AvatarMirrorMode;
  proactiveVideo: boolean;
  selectedVoice: string;
  thinkingMode: 'minimal' | 'low' | 'medium';
  error: string | null;
  micLevel: number;
  aiAudioLevel: number;
  isAiSpeaking: boolean;
  motionState: MotionMirrorState;
  transcripts: LiveTranscriptTurn[];
  videoRef: React.RefObject<HTMLVideoElement | null>;
  setMicMuted: (muted: boolean) => void;
  setMirrorX: (mirror: boolean) => void;
  setMirrorMode: (mode: AvatarMirrorMode) => void;
  setProactiveVideo: (proactive: boolean) => void;
  setSelectedVoice: (voice: string) => void;
  setThinkingMode: (mode: 'minimal' | 'low' | 'medium') => void;
  sendAvatarInCall: boolean;
  setSendAvatarInCall: (useAvatar: boolean) => void;
  registerStageCanvas: (canvas: HTMLCanvasElement | null) => void;
  startPreviewOnly: () => Promise<boolean>;
  startCall: () => Promise<void>;
  stopCall: () => void;
  stopPreviewAndCall: () => void;
  sendTextPrompt: (text: string) => void;
  clearTranscripts: () => void;
  clearError: () => void;
  sampleMotionNow: () => MotionMirrorState;
  getLiveAudioMetrics: () => { aiAudioLevel: number; isAiSpeaking: boolean };
}

export function useGeminiVideoCall(): UseGeminiVideoCallReturn {
  const [connectionState, setConnectionState] = useState<VideoCallConnectionState>('idle');
  const [cameraActive, setCameraActive] = useState(false);
  const [micMuted, setMicMutedState] = useState(false);
  const [mirrorX, setMirrorX] = useState(true);
  const [mirrorMode, setMirrorMode] = useState<AvatarMirrorMode>('mirror_all');
  const [proactiveVideo, setProactiveVideo] = useState(false);
  const [selectedVoice, setSelectedVoice] = useState('Zephyr');
  const [thinkingMode, setThinkingMode] = useState<'minimal' | 'low' | 'medium'>('minimal');
  const [error, setError] = useState<string | null>(null);
  const [micLevel, setMicLevel] = useState(0);
  const [aiAudioLevel, setAiAudioLevel] = useState(0);
  const [isAiSpeaking, setIsAiSpeaking] = useState(false);
  const [motionState, setMotionState] = useState<MotionMirrorState>(DEFAULT_MOTION_STATE);
  const [transcripts, setTranscripts] = useState<LiveTranscriptTurn[]>([]);
  const [sendAvatarInCall, setSendAvatarInCall] = useState(true);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const trackerRef = useRef<RealtimeMotionTracker | null>(null);

  const micMutedRef = useRef(micMuted);
  micMutedRef.current = micMuted;
  const mirrorXRef = useRef(mirrorX);
  mirrorXRef.current = mirrorX;
  const sendAvatarInCallRef = useRef(sendAvatarInCall);
  sendAvatarInCallRef.current = sendAvatarInCall;

  const inputAudioCtxRef = useRef<AudioContext | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const sourceNodeRef = useRef<MediaStreamAudioSourceNode | null>(null);

  const outputAudioCtxRef = useRef<AudioContext | null>(null);
  const outputAnalyserRef = useRef<AnalyserNode | null>(null);
  const nextStartTimeRef = useRef(0);
  const activeOutputSourcesRef = useRef<Set<AudioBufferSourceNode>>(new Set());

  const videoFrameTimerRef = useRef<number | null>(null);
  const jpegCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const aiSpeakingTimeoutRef = useRef<number | null>(null);
  const liveAiLevelRef = useRef(0);
  const liveIsAiSpeakingRef = useRef(false);
  const liveMicLevelRef = useRef(0);
  const previewAudioCtxRef = useRef<AudioContext | null>(null);
  const previewAnalyserRef = useRef<AnalyserNode | null>(null);

  const appendTranscript = useCallback((speaker: 'user' | 'ai' | 'system', chunk: string) => {
    const clean = chunk;
    if (!clean.trim() && speaker !== 'ai' && speaker !== 'user') return;
    setTranscripts((prev) => {
      const last = prev[prev.length - 1];
      if (
        last &&
        last.speaker === speaker &&
        speaker !== 'system' &&
        Date.now() - last.timestamp < 8000
      ) {
        const updated = [...prev];
        updated[updated.length - 1] = {
          ...last,
          text: `${last.text}${clean}`,
          timestamp: Date.now(),
        };
        return updated;
      }
      const next = [
        ...prev,
        {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          speaker,
          text: clean.trimStart(),
          timestamp: Date.now(),
        },
      ];
      return next.slice(-60);
    });
  }, []);

  const stopAudioOutputPlayback = useCallback(() => {
    for (const src of activeOutputSourcesRef.current) {
      try {
        src.stop();
        src.disconnect();
      } catch {
        // ignore
      }
    }
    activeOutputSourcesRef.current.clear();
    if (outputAudioCtxRef.current) {
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    } else {
      nextStartTimeRef.current = 0;
    }
    liveIsAiSpeakingRef.current = false;
    liveAiLevelRef.current = 0;
    setIsAiSpeaking(false);
    setAiAudioLevel(0);
  }, []);

  const play24kAudioChunk = useCallback((base64Pcm: string) => {
    try {
      let ctx = outputAudioCtxRef.current;
      if (!ctx || ctx.state === 'closed') {
        ctx = new AudioContext({ sampleRate: 24000 });
        outputAudioCtxRef.current = ctx;
      }
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }

      if (!outputAnalyserRef.current) {
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.connect(ctx.destination);
        outputAnalyserRef.current = analyser;
      }

      const floatData = base64Pcm16ToFloat32(base64Pcm);
      if (floatData.length === 0) return;

      const buffer = ctx.createBuffer(1, floatData.length, 24000);
      buffer.getChannelData(0).set(floatData);

      const source = ctx.createBufferSource();
      source.buffer = buffer;
      source.connect(outputAnalyserRef.current);

      const now = ctx.currentTime;
      if (nextStartTimeRef.current < now + 0.015) {
        nextStartTimeRef.current = now + 0.03;
      }
      const startAt = nextStartTimeRef.current;
      nextStartTimeRef.current = startAt + buffer.duration;

      activeOutputSourcesRef.current.add(source);
      source.onended = () => {
        activeOutputSourcesRef.current.delete(source);
        if (activeOutputSourcesRef.current.size === 0) {
          if (aiSpeakingTimeoutRef.current) {
            window.clearTimeout(aiSpeakingTimeoutRef.current);
          }
          aiSpeakingTimeoutRef.current = window.setTimeout(() => {
            if (activeOutputSourcesRef.current.size === 0) {
              liveIsAiSpeakingRef.current = false;
              liveAiLevelRef.current = 0;
              setIsAiSpeaking(false);
              setAiAudioLevel(0);
            }
          }, 180);
        }
      };

      liveIsAiSpeakingRef.current = true;
      setIsAiSpeaking(true);
      source.start(startAt);
    } catch {
      // ignore malformed audio chunk
    }
  }, []);

  const teardownStreamingOnly = useCallback(() => {
    if (videoFrameTimerRef.current !== null) {
      window.clearInterval(videoFrameTimerRef.current);
      videoFrameTimerRef.current = null;
    }

    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
        processorRef.current.onaudioprocess = null;
      } catch {
        // ignore
      }
      processorRef.current = null;
    }
    if (sourceNodeRef.current) {
      try {
        sourceNodeRef.current.disconnect();
      } catch {
        // ignore
      }
      sourceNodeRef.current = null;
    }
    if (inputAudioCtxRef.current && inputAudioCtxRef.current.state !== 'closed') {
      void inputAudioCtxRef.current.close().catch(() => {});
      inputAudioCtxRef.current = null;
    }

    stopAudioOutputPlayback();

    if (wsRef.current) {
      try {
        if (wsRef.current.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({ type: 'stop' }));
        }
        wsRef.current.close(1000, 'Call ended');
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
    setMicLevel(0);
  }, [stopAudioOutputPlayback]);

  const stopCall = useCallback(() => {
    teardownStreamingOnly();
    setConnectionState('idle');
  }, [teardownStreamingOnly]);

  const stopPreviewAndCall = useCallback(() => {
    teardownStreamingOnly();
    setConnectionState('idle');

    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    if (previewAudioCtxRef.current && previewAudioCtxRef.current.state !== 'closed') {
      void previewAudioCtxRef.current.close().catch(() => {});
    }
    previewAudioCtxRef.current = null;
    previewAnalyserRef.current = null;
    liveMicLevelRef.current = 0;
    setCameraActive(false);
    setMotionState(DEFAULT_MOTION_STATE);
  }, [teardownStreamingOnly]);

  const ensureMediaPreview = useCallback(async (): Promise<MediaStream | null> => {
    if (streamRef.current && streamRef.current.active) {
      return streamRef.current;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError('Seu navegador não suporta captura de câmera/microfone (getUserMedia).');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 1280 },
          height: { ideal: 720 },
          facingMode: 'user',
        },
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      streamRef.current = stream;
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play().catch(() => {});
      }
      setCameraActive(true);
      setError(null);

      if (!trackerRef.current) {
        trackerRef.current = new RealtimeMotionTracker();
      }
      void trackerRef.current.initMediaPipe();

      // Lightweight preview mic analyser so avatar mouth mirrors speech even during camera test
      try {
        if (!previewAudioCtxRef.current || previewAudioCtxRef.current.state === 'closed') {
          const pCtx = new AudioContext();
          const pSrc = pCtx.createMediaStreamSource(stream);
          const pAnalyser = pCtx.createAnalyser();
          pAnalyser.fftSize = 256;
          pSrc.connect(pAnalyser);
          previewAudioCtxRef.current = pCtx;
          previewAnalyserRef.current = pAnalyser;
        }
      } catch {
        // optional mic preview meter
      }
      return stream;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Permissão de câmera/microfone negada ou dispositivo não encontrado no PC.';
      setError(`Não foi possível abrir câmera e microfone: ${msg}`);
      return null;
    }
  }, []);

  const startPreviewOnly = useCallback(async (): Promise<boolean> => {
    const stream = await ensureMediaPreview();
    return Boolean(stream);
  }, [ensureMediaPreview]);

  const startCall = useCallback(async () => {
    setError(null);
    const stream = await ensureMediaPreview();
    if (!stream) return;

    teardownStreamingOnly();
    setConnectionState('connecting');

    // Prepare 24kHz AudioContext cleanly inside user gesture
    try {
      if (!outputAudioCtxRef.current || outputAudioCtxRef.current.state === 'closed') {
        outputAudioCtxRef.current = new AudioContext({ sampleRate: 24000 });
      }
      if (outputAudioCtxRef.current.state === 'suspended') {
        await outputAudioCtxRef.current.resume();
      }
      if (!outputAnalyserRef.current) {
        const analyser = outputAudioCtxRef.current.createAnalyser();
        analyser.fftSize = 256;
        analyser.connect(outputAudioCtxRef.current.destination);
        outputAnalyserRef.current = analyser;
      }
      nextStartTimeRef.current = outputAudioCtxRef.current.currentTime;
    } catch {
      // ignore AudioContext init warning
    }

    const wsUrl = buildGeminiLiveWsUrl({
      voice: selectedVoice,
      proactive: proactiveVideo,
      thinking: thinkingMode,
    });
    const ws = new WebSocket(wsUrl);
    wsRef.current = ws;

    ws.onmessage = (ev) => {
      try {
        const msg = JSON.parse(String(ev.data)) as {
          type?: string;
          data?: string;
          text?: string;
          message?: string;
          name?: string;
          summary?: string;
        };
        if (msg.type === 'ready') {
          setConnectionState('connected');
          appendTranscript('system', `Chamada ao vivo conectada (${selectedVoice}). Pode falar!`);
        } else if (msg.type === 'audio' && msg.data) {
          play24kAudioChunk(msg.data);
        } else if (msg.type === 'input_transcript' && msg.text) {
          appendTranscript('user', msg.text);
        } else if (msg.type === 'output_transcript' && msg.text) {
          appendTranscript('ai', msg.text);
        } else if (msg.type === 'interrupted') {
          stopAudioOutputPlayback();
        } else if (msg.type === 'tool_activity' && msg.summary) {
          appendTranscript('system', `[A30] ${msg.summary}`);
        } else if (msg.type === 'error' && msg.message) {
          setError(msg.message);
          setConnectionState('error');
          teardownStreamingOnly();
        }
      } catch {
        // ignore parse error
      }
    };

    ws.onerror = () => {
      setError('Falha na conexão WebSocket da chamada de vídeo.');
      setConnectionState('error');
    };

    ws.onclose = () => {
      if (wsRef.current === ws) {
        wsRef.current = null;
        setConnectionState((prev) => (prev === 'error' ? 'error' : 'idle'));
      }
    };

    ws.onopen = () => {
      // 1. Start 16kHz PCM mic capture
      try {
        const inputCtx = new AudioContext({ sampleRate: 16000 });
        inputAudioCtxRef.current = inputCtx;
        if (inputCtx.state === 'suspended') {
          void inputCtx.resume();
        }
        const src = inputCtx.createMediaStreamSource(stream);
        const proc = inputCtx.createScriptProcessor(4096, 1, 1);
        sourceNodeRef.current = src;
        processorRef.current = proc;

        // Connect through silent gain node so ScriptProcessor fires without local feedback echo
        const silentGain = inputCtx.createGain();
        silentGain.gain.value = 0;
        src.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(inputCtx.destination);

        proc.onaudioprocess = (audioEv) => {
          const channel = audioEv.inputBuffer.getChannelData(0);
          let sumSq = 0;
          for (let i = 0; i < channel.length; i++) {
            sumSq += channel[i] * channel[i];
          }
          const rms = Math.sqrt(sumSq / channel.length);
          const normMic = micMutedRef.current ? 0 : Math.min(1, rms * 6);
          liveMicLevelRef.current = normMic;
          setMicLevel(normMic);

          if (micMutedRef.current) return;
          const activeWs = wsRef.current;
          if (!activeWs || activeWs.readyState !== WebSocket.OPEN) return;
          const b64 = float32ToPcm16Base64(channel);
          activeWs.send(JSON.stringify({ type: 'audio', data: b64 }));
        };
      } catch (err) {
        setError(
          err instanceof Error ? `Erro ao capturar microfone: ${err.message}` : 'Erro no microfone.'
        );
      }

      // 2. Start 1 FPS JPEG frame stream (live animated avatar OR real webcam, switchable mid-call)
      if (!jpegCanvasRef.current) {
        const jc = document.createElement('canvas');
        jc.width = 640;
        jc.height = 480;
        jpegCanvasRef.current = jc;
      }
      videoFrameTimerRef.current = window.setInterval(() => {
        const activeWs = wsRef.current;
        const vid = videoRef.current;
        const avatarCanvas = stageCanvasRef.current;
        const jc = jpegCanvasRef.current;
        if (!activeWs || activeWs.readyState !== WebSocket.OPEN || !jc) return;
        const jctx = jc.getContext('2d');
        if (!jctx) return;

        if (sendAvatarInCallRef.current && avatarCanvas && avatarCanvas.width > 0) {
          jctx.drawImage(avatarCanvas, 0, 0, jc.width, jc.height);
        } else if (vid && vid.readyState >= 2 && vid.videoWidth > 0) {
          jctx.save();
          if (mirrorXRef.current) {
            jctx.translate(jc.width, 0);
            jctx.scale(-1, 1);
          }
          jctx.drawImage(vid, 0, 0, jc.width, jc.height);
          jctx.restore();
        } else {
          return;
        }

        const dataUrl = jc.toDataURL('image/jpeg', 0.76);
        const comma = dataUrl.indexOf(',');
        if (comma !== -1) {
          activeWs.send(JSON.stringify({ type: 'video', data: dataUrl.slice(comma + 1) }));
        }
      }, 1000);
    };
  }, [
    appendTranscript,
    ensureMediaPreview,
    play24kAudioChunk,
    proactiveVideo,
    selectedVoice,
    stopAudioOutputPlayback,
    teardownStreamingOnly,
    thinkingMode,
  ]);

  const sendTextPrompt = useCallback(
    (text: string) => {
      const clean = text.trim();
      if (!clean) return;
      const activeWs = wsRef.current;
      if (activeWs && activeWs.readyState === WebSocket.OPEN) {
        activeWs.send(JSON.stringify({ type: 'text', text: clean }));
        appendTranscript('user', clean);
      }
    },
    [appendTranscript]
  );

  const setMicMuted = useCallback((muted: boolean) => {
    setMicMutedState(muted);
  }, []);

  const sampleMotionNow = useCallback((): MotionMirrorState => {
    const vid = videoRef.current;
    const tracker = trackerRef.current;
    if (!vid || !tracker) return DEFAULT_MOTION_STATE;
    if (previewAnalyserRef.current && wsRef.current?.readyState !== WebSocket.OPEN) {
      if (micMutedRef.current) {
        liveMicLevelRef.current = 0;
      } else {
        const data = new Uint8Array(previewAnalyserRef.current.frequencyBinCount);
        previewAnalyserRef.current.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        liveMicLevelRef.current = Math.min(1, rms * 6.5);
      }
    }
    const next = tracker.updateFromVideo(
      vid,
      mirrorXRef.current,
      micMutedRef.current ? 0 : liveMicLevelRef.current
    );
    return next;
  }, []);

  const getLiveAudioMetrics = useCallback(() => {
    const analyser = outputAnalyserRef.current;
    if (analyser && liveIsAiSpeakingRef.current) {
      const data = new Uint8Array(analyser.frequencyBinCount);
      analyser.getByteTimeDomainData(data);
      let sum = 0;
      for (let i = 0; i < data.length; i++) {
        const v = (data[i] - 128) / 128;
        sum += v * v;
      }
      const rms = Math.sqrt(sum / data.length);
      liveAiLevelRef.current = Math.min(1, rms * 3.8);
    } else {
      liveAiLevelRef.current = liveAiLevelRef.current * 0.8;
    }
    return {
      aiAudioLevel: liveAiLevelRef.current,
      isAiSpeaking: liveIsAiSpeakingRef.current,
    };
  }, []);

  // Periodic UI state sync (~10 FPS for HUD numbers; 60 FPS canvas reads sampleMotionNow directly)
  useEffect(() => {
    if (!cameraActive) return;
    const timer = window.setInterval(() => {
      if (trackerRef.current) {
        setMotionState({ ...trackerRef.current.getLatestState() });
      }
      setAiAudioLevel(liveAiLevelRef.current);
    }, 100);
    return () => window.clearInterval(timer);
  }, [cameraActive]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      stopPreviewAndCall();
      trackerRef.current?.dispose();
      trackerRef.current = null;
      if (outputAudioCtxRef.current && outputAudioCtxRef.current.state !== 'closed') {
        void outputAudioCtxRef.current.close().catch(() => {});
        outputAudioCtxRef.current = null;
      }
    };
  }, [stopPreviewAndCall]);

  const registerStageCanvas = useCallback((canvas: HTMLCanvasElement | null) => {
    stageCanvasRef.current = canvas;
  }, []);

  return {
    connectionState,
    cameraActive,
    micMuted,
    mirrorX,
    mirrorMode,
    proactiveVideo,
    selectedVoice,
    thinkingMode,
    error,
    micLevel,
    aiAudioLevel,
    isAiSpeaking,
    motionState,
    transcripts,
    videoRef,
    sendAvatarInCall,
    setSendAvatarInCall,
    registerStageCanvas,
    setMicMuted,
    setMirrorX,
    setMirrorMode,
    setProactiveVideo,
    setSelectedVoice,
    setThinkingMode,
    startPreviewOnly,
    startCall,
    stopCall,
    stopPreviewAndCall,
    sendTextPrompt,
    clearTranscripts: () => setTranscripts([]),
    clearError: () => setError(null),
    sampleMotionNow,
    getLiveAudioMetrics,
  };
}
