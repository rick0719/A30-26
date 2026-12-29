import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  ChevronDown,
  ChevronUp,
  Eye,
  EyeOff,
  FlipHorizontal2,
  Loader2,
  Mic,
  MicOff,
  MonitorSmartphone,
  Phone,
  PhoneCall,
  PhoneOff,
  PictureInPicture2,
  RefreshCw,
  Send,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  UserCheck,
  Video,
  Volume2,
  X,
} from 'lucide-react';
import avatarAssistantImg from '../assets/images/avatar_a30_assistant_1796498058340.jpg';
import avatarEngineerImg from '../assets/images/avatar_cyber_engineer_1796498059075.jpg';
import avatarAndroidImg from '../assets/images/avatar_hologram_android_1796498060310.jpg';
import { api } from '../lib/api';
import {
  DEFAULT_AVATAR_ANCHORS,
  renderMirroredAvatarCanvas,
  type AvatarFacialAnchors,
} from '../lib/avatarMeshRenderer';
import {
  DEFAULT_MOTION_STATE,
  detectPortraitFaceAnchors,
} from '../lib/realtimeMotionTracker';
import { useGeminiVideoCall } from '../lib/useGeminiVideoCall';
import type { GeminiLiveVoiceOption, HostStatus } from '../types/a30';

interface VideoCallViewProps {
  hasGeminiKey: boolean;
  hostStatus: HostStatus;
}

interface AvatarPresetItem {
  id: string;
  label: string;
  src: string;
}

interface WhatsAppQuickContact {
  jid: string;
  name: string;
  lastMessagePreview: string;
}

interface AndroidScreenFrameState {
  dataUrl: string;
  width: number;
  height: number;
  capturedAt: number;
}

const DEFAULT_AVATARS: AvatarPresetItem[] = [
  { id: 'copilot', label: 'Co-piloto A30', src: avatarAssistantImg },
  { id: 'engineer', label: 'Engenheira Cyber', src: avatarEngineerImg },
  { id: 'android', label: 'Androide Titânio', src: avatarAndroidImg },
];

const FALLBACK_VOICES: GeminiLiveVoiceOption[] = [
  { id: 'Zephyr', display_name: 'Zephyr', description: 'Clara e natural' },
  { id: 'Kore', display_name: 'Kore', description: 'Firme e expressiva' },
  { id: 'Puck', display_name: 'Puck', description: 'Animada e leve' },
  { id: 'Charon', display_name: 'Charon', description: 'Grave e estável' },
  { id: 'Fenrir', display_name: 'Fenrir', description: 'Assertiva e direta' },
];

export const VideoCallView: React.FC<VideoCallViewProps> = ({
  hasGeminiKey,
  hostStatus,
}) => {
  const call = useGeminiVideoCall();

  // Live Avatar & Camera state
  const [avatars, setAvatars] = useState<AvatarPresetItem[]>(DEFAULT_AVATARS);
  const [selectedAvatarId, setSelectedAvatarId] = useState<string>('copilot');
  const [showPipWebcam, setShowPipWebcam] = useState(true);
  const [voices, setVoices] = useState<GeminiLiveVoiceOption[]>(FALLBACK_VOICES);
  const [voicesLoaded, setVoicesLoaded] = useState(false);
  const [quickText, setQuickText] = useState('');
  const [avatarLoadError, setAvatarLoadError] = useState(false);
  const [pipActive, setPipActive] = useState(false);
  const [pipError, setPipError] = useState<string | null>(null);

  // Optional WhatsApp A30 Call + PiP screen drawer (inside same unified view)
  const [waPanelOpen, setWaPanelOpen] = useState(false);
  const [waContactInput, setWaContactInput] = useState('');
  const [waContacts, setWaContacts] = useState<WhatsAppQuickContact[]>([]);
  const [waCallBusy, setWaCallBusy] = useState(false);
  const [waHangupBusy, setWaHangupBusy] = useState(false);
  const [waCallError, setWaCallError] = useState<string | null>(null);
  const [waCallSummary, setWaCallSummary] = useState<string | null>(null);
  const [a30MirrorActive, setA30MirrorActive] = useState(false);
  const [a30Frame, setA30Frame] = useState<AndroidScreenFrameState | null>(null);
  const [tapFeedback, setTapFeedback] = useState<{ xPct: number; yPct: number } | null>(null);
  const screenInFlightRef = useRef(false);

  const stageCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const avatarPipVideoRef = useRef<HTMLVideoElement | null>(null);
  const avatarStreamRef = useRef<MediaStream | null>(null);
  const avatarImgRef = useRef<HTMLImageElement | null>(null);
  const avatarAnchorsRef = useRef<AvatarFacialAnchors>(DEFAULT_AVATAR_ANCHORS);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const transcriptEndRef = useRef<HTMLDivElement | null>(null);
  const customUrlsRef = useRef<string[]>([]);

  const selectedAvatar = useMemo(
    () => avatars.find((a) => a.id === selectedAvatarId) || avatars[0],
    [avatars, selectedAvatarId]
  );

  // Register canvas with live call hook so outgoing call frames reflect live avatar changes in real time
  useEffect(() => {
    call.registerStageCanvas(stageCanvasRef.current);
    return () => call.registerStageCanvas(null);
  }, [call]);

  // Load voices from server if Gemini key is configured
  useEffect(() => {
    if (!hasGeminiKey || voicesLoaded) return;
    let active = true;
    void api
      .getGeminiLiveVoices()
      .then((res) => {
        if (!active) return;
        if (Array.isArray(res.voices) && res.voices.length > 0) {
          setVoices(res.voices.slice(0, 40));
          setVoicesLoaded(true);
        }
      })
      .catch(() => {
        // Keep standard presets when voices list fails
      });
    return () => {
      active = false;
    };
  }, [hasGeminiKey, voicesLoaded]);

  // Preload selected avatar image + calibrate exact facial anchors automatically
  useEffect(() => {
    let active = true;
    setAvatarLoadError(false);
    avatarAnchorsRef.current = DEFAULT_AVATAR_ANCHORS;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (!active) return;
      avatarImgRef.current = img;
      setAvatarLoadError(false);
      void detectPortraitFaceAnchors(img).then((anchors) => {
        if (active && avatarImgRef.current === img) {
          avatarAnchorsRef.current = anchors;
        }
      });
    };
    img.onerror = () => {
      if (!active) return;
      setAvatarLoadError(true);
    };
    img.src = selectedAvatar.src;
    return () => {
      active = false;
    };
  }, [selectedAvatar.src]);

  // Cleanup uploaded object URLs & PiP capture stream on unmount
  useEffect(() => {
    return () => {
      for (const u of customUrlsRef.current) {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
      if (avatarStreamRef.current) {
        for (const t of avatarStreamRef.current.getTracks()) {
          try {
            t.stop();
          } catch {
            // ignore
          }
        }
      }
    };
  }, []);

  // Scroll live transcripts smoothly
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [call.transcripts]);

  // 60 FPS GPU Avatar Motion Mirror & Lip-Sync render loop
  const {
    cameraActive,
    mirrorMode,
    mirrorX,
    sendAvatarInCall,
    connectionState,
    sampleMotionNow,
    getLiveAudioMetrics,
  } = call;

  useEffect(() => {
    let rafId = 0;
    const renderLoop = (nowMs: number) => {
      const canvas = stageCanvasRef.current;
      const img = avatarImgRef.current;
      const webcamEl = call.videoRef.current;

      if (canvas) {
        const motion = cameraActive ? sampleMotionNow() : DEFAULT_MOTION_STATE;
        const { aiAudioLevel, isAiSpeaking } = getLiveAudioMetrics();

        // When user switches mid-call to "Minha Câmera Real", render mirrored webcam onto main stage
        if (!sendAvatarInCall && cameraActive && webcamEl && webcamEl.readyState >= 2) {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            const w = canvas.width;
            const h = canvas.height;
            ctx.save();
            ctx.fillStyle = '#05080D';
            ctx.fillRect(0, 0, w, h);
            if (mirrorX) {
              ctx.translate(w, 0);
              ctx.scale(-1, 1);
            }
            const vidAspect = webcamEl.videoWidth / Math.max(1, webcamEl.videoHeight);
            const canvasAspect = w / h;
            let dw = w;
            let dh = h;
            if (vidAspect > canvasAspect) {
              dh = h;
              dw = h * vidAspect;
            } else {
              dw = w;
              dh = w / vidAspect;
            }
            ctx.drawImage(webcamEl, (w - dw) * 0.5, (h - dh) * 0.5, dw, dh);
            ctx.restore();
          }
        } else if (img && img.complete && img.naturalWidth > 0) {
          renderMirroredAvatarCanvas(canvas, img, {
            motion,
            mirrorMode,
            aiAudioLevel,
            isAiSpeaking,
            isConnected: connectionState === 'connected',
            timeSec: nowMs * 0.001,
            anchors: avatarAnchorsRef.current,
          });
        } else {
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.fillStyle = '#05080D';
            ctx.fillRect(0, 0, canvas.width, canvas.height);
          }
        }
      }
      rafId = window.requestAnimationFrame(renderLoop);
    };
    rafId = window.requestAnimationFrame(renderLoop);
    return () => window.cancelAnimationFrame(rafId);
  }, [
    cameraActive,
    connectionState,
    getLiveAudioMetrics,
    mirrorMode,
    mirrorX,
    sampleMotionNow,
    sendAvatarInCall,
    call.videoRef,
  ]);

  // WhatsApp A30 quick contacts & screen capture
  const loadQuickContacts = useCallback(async () => {
    if (!hostStatus.online) return;
    try {
      const res = await api.getWhatsAppChats('');
      const items = (res.chats || [])
        .filter((c) => !c.isGroup && c.jid && !c.jid.endsWith('@g.us'))
        .slice(0, 10)
        .map((c) => ({
          jid: c.jid,
          name: c.name || c.jid.replace(/@.+$/, ''),
          lastMessagePreview: c.lastMessagePreview || '',
        }));
      setWaContacts(items);
    } catch {
      // ignore if bridge offline
    }
  }, [hostStatus.online]);

  useEffect(() => {
    if (waPanelOpen) {
      void loadQuickContacts();
    }
  }, [waPanelOpen, loadQuickContacts]);

  const captureA30ScreenOnce = useCallback(async () => {
    if (!hostStatus.online || screenInFlightRef.current) return;
    screenInFlightRef.current = true;
    try {
      const res = await api.getAndroidScreenFrame();
      if (res.ok && res.base64) {
        setA30Frame({
          dataUrl: `data:${res.mime || 'image/jpeg'};base64,${res.base64}`,
          width: res.width || 1080,
          height: res.height || 2340,
          capturedAt: res.capturedAt || Date.now(),
        });
      }
    } catch {
      // ignore transient capture failure
    } finally {
      screenInFlightRef.current = false;
    }
  }, [hostStatus.online]);

  useEffect(() => {
    if (!a30MirrorActive || !hostStatus.online) return;
    void captureA30ScreenOnce();
    const timer = window.setInterval(() => {
      void captureA30ScreenOnce();
    }, 900);
    return () => window.clearInterval(timer);
  }, [a30MirrorActive, hostStatus.online, captureA30ScreenOnce]);

  const handleStartWhatsAppCall = async (tipo: 'video' | 'voz') => {
    const contato = waContactInput.trim();
    if (!contato) {
      setWaCallError('Informe o nome ou número do contato.');
      return;
    }
    setWaCallBusy(true);
    setWaCallError(null);
    setWaCallSummary(null);
    setA30MirrorActive(true);
    try {
      const res = await api.callWhatsAppViaRoot({
        contato,
        tipo,
        confirmarAutomaticamente: true,
      });
      if (!res.ok) {
        setWaCallError(res.error || 'Falha ao iniciar chamada no A30.');
      } else {
        setWaCallSummary(
          `Chamada de ${tipo === 'video' ? 'vídeo' : 'voz'} iniciada no A30 com ${res.contatoResolvido || contato}.`
        );
      }
      void captureA30ScreenOnce();
    } catch (err) {
      setWaCallError(err instanceof Error ? err.message : 'Erro ao ligar pelo A30.');
    } finally {
      setWaCallBusy(false);
    }
  };

  const handleHangupWhatsAppCall = async () => {
    setWaHangupBusy(true);
    try {
      const res = await api.hangupWhatsAppViaRoot();
      if (res.ok) {
        setWaCallSummary('Chamada encerrada no Galaxy A30.');
      } else {
        setWaCallError(res.error || 'Falha ao encerrar chamada.');
      }
      void captureA30ScreenOnce();
    } catch (err) {
      setWaCallError(err instanceof Error ? err.message : 'Erro ao encerrar.');
    } finally {
      setWaHangupBusy(false);
    }
  };

  const handleScreenTap = async (e: React.MouseEvent<HTMLImageElement>) => {
    if (!hostStatus.online || !a30Frame) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const normX = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
    const normY = Math.max(0, Math.min(1, (e.clientY - rect.top) / rect.height));
    setTapFeedback({ xPct: normX * 100, yPct: normY * 100 });
    window.setTimeout(() => setTapFeedback(null), 450);
    try {
      await api.tapAndroidScreen({
        normX,
        normY,
        width: a30Frame.width,
        height: a30Frame.height,
      });
      window.setTimeout(() => void captureA30ScreenOnce(), 350);
    } catch {
      // ignore tap error
    }
  };

  // Floating Picture-in-Picture of the Live Avatar Canvas stream
  const handleToggleAvatarPip = async () => {
    setPipError(null);
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
        setPipActive(false);
        return;
      }
      const canvas = stageCanvasRef.current;
      const vid = avatarPipVideoRef.current;
      if (!canvas || !vid || typeof canvas.captureStream !== 'function') {
        setPipError('Seu navegador não suporta janela flutuante (Picture-in-Picture) do avatar.');
        return;
      }
      if (!avatarStreamRef.current) {
        avatarStreamRef.current = canvas.captureStream(30);
      }
      if (vid.srcObject !== avatarStreamRef.current) {
        vid.srcObject = avatarStreamRef.current;
      }
      await vid.play();
      await vid.requestPictureInPicture();
      setPipActive(true);
    } catch (err) {
      setPipError(
        err instanceof Error
          ? `Não foi possível abrir a janela flutuante do avatar: ${err.message}`
          : 'Navegador bloqueou Picture-in-Picture.'
      );
    }
  };

  const handleUploadCustomAvatar = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !file.type.startsWith('image/')) return;
    const objectUrl = URL.createObjectURL(file);
    customUrlsRef.current.push(objectUrl);
    const id = `custom-${Date.now()}`;
    const label = file.name.replace(/\.[^.]+$/, '').slice(0, 18) || 'Minha Foto';
    setAvatars((prev) => [...prev, { id, label, src: objectUrl }]);
    setSelectedAvatarId(id);
    call.setSendAvatarInCall(true);
    e.target.value = '';
  };

  const handleQuickSend = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickText.trim()) return;
    call.sendTextPrompt(quickText);
    setQuickText('');
  };

  const latestSubtitle = useMemo(() => {
    for (let i = call.transcripts.length - 1; i >= 0; i--) {
      const item = call.transcripts[i];
      if (item.speaker === 'ai' || item.speaker === 'user') {
        return item;
      }
    }
    return null;
  }, [call.transcripts]);

  const isCallActive =
    call.connectionState === 'connected' || call.connectionState === 'connecting';

  const statusText =
    call.connectionState === 'connected'
      ? 'Chamada ao Vivo Ativa'
      : call.connectionState === 'connecting'
        ? 'Conectando chamada ao vivo...'
        : call.connectionState === 'error'
          ? 'Falha na Conexão'
          : call.cameraActive
            ? 'Avatar Espelhando em Tempo Real'
            : 'Pronto para Iniciar Chamada';

  return (
    <div className="space-y-5">
      {/* Unified Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-display font-bold tracking-tight text-slate-50">
            Chamada de Vídeo em Tempo Real
          </h1>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1.5 text-slate-200 font-medium">
              {call.connectionState === 'connected' && (
                <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
              )}
              {statusText}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">
              {call.motionState.engine === 'mediapipe'
                ? 'Malha 3D WebGL + MediaPipe'
                : 'Malha 3D WebGL + Áudio'}
            </span>
            <span aria-hidden="true">·</span>
            <span>{hostStatus.online ? 'A30 Conectado' : 'A30 Offline'}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleToggleAvatarPip()}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              pipActive
                ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                : 'border-slate-700 bg-[#080D12] text-slate-200 hover:border-emerald-500/40'
            }`}
          >
            <PictureInPicture2 className="w-3.5 h-3.5" />
            <span>{pipActive ? 'Fechar Janela Flutuante' : 'Avatar Flutuante (PiP)'}</span>
          </button>

          <button
            type="button"
            onClick={() => call.setMirrorX(!call.mirrorX)}
            className={`min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              call.mirrorX
                ? 'border-emerald-500/40 bg-emerald-500/12 text-emerald-200'
                : 'border-slate-700 bg-[#080D12] text-slate-300 hover:border-slate-500'
            }`}
          >
            <FlipHorizontal2 className="w-3.5 h-3.5" />
            <span>{call.mirrorX ? 'Espelho X: On' : 'Espelho X: Off'}</span>
          </button>

          <button
            type="button"
            onClick={() => setShowPipWebcam((v) => !v)}
            className="min-h-[38px] px-3 py-1.5 rounded-lg border border-slate-700 bg-[#080D12] hover:border-emerald-500/40 text-xs font-medium text-slate-200 flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0"
          >
            {showPipWebcam ? <Eye className="w-3.5 h-3.5" /> : <EyeOff className="w-3.5 h-3.5" />}
            <span>{showPipWebcam ? 'Ocultar Webcam' : 'Mostrar Webcam'}</span>
          </button>
        </div>
      </div>

      {/* Banners */}
      {!hasGeminiKey && (
        <div className="p-3.5 rounded-lg border border-amber-500/35 bg-amber-500/10 text-xs text-amber-100 leading-relaxed">
          Para conversar por voz na chamada ao vivo com IA, cadastre <span className="font-semibold">GEMINI_API_KEY</span> em{' '}
          <span className="font-semibold">Settings &gt; Secrets</span> (ou no <span className="font-mono">.env</span> local).
          Enquanto isso, clique em <span className="font-semibold">Testar Câmera</span> para ver seu avatar vivo em 60 FPS ou use o painel do <span className="font-semibold">WhatsApp no A30</span> ao lado.
        </div>
      )}

      {(call.error || pipError) && (
        <div className="p-3.5 rounded-lg border border-rose-500/40 bg-rose-500/10 text-xs text-rose-200 flex items-center justify-between gap-3">
          <span>{call.error || pipError}</span>
          <button
            type="button"
            onClick={() => {
              call.clearError();
              setPipError(null);
            }}
            className="px-2.5 py-1 rounded bg-rose-500/20 hover:bg-rose-500/30 text-rose-100 font-medium whitespace-nowrap shrink-0"
          >
            Fechar
          </button>
        </div>
      )}

      {/* Main 2-Column Unified Stage */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
        {/* Left 8 Cols: Hardware-Accelerated Live Avatar Stage + Call Controls */}
        <div className="lg:col-span-8 flex flex-col gap-4 min-w-0">
          <div className="relative rounded-xl border border-emerald-500/20 bg-[#05080D] overflow-hidden aspect-[4/3] w-full flex items-center justify-center">
            <canvas
              ref={stageCanvasRef}
              width={960}
              height={720}
              className="w-full h-full object-cover block"
            />

            {/* Hidden video sink for Picture-in-Picture floating avatar window */}
            <video
              ref={avatarPipVideoRef}
              muted
              playsInline
              className="w-px h-px opacity-0 pointer-events-none absolute"
            />

            {avatarLoadError && call.sendAvatarInCall && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-[#080D12] text-slate-400 text-xs gap-2 p-6 text-center">
                <UserCheck className="w-10 h-10 text-emerald-400/70" />
                <span>Não foi possível carregar o retrato selecionado. Escolha outro avatar ou envie uma foto.</span>
              </div>
            )}

            {/* Corner PiP: Galaxy A30 live screen when WhatsApp A30 call/mirroring is active */}
            {a30MirrorActive && a30Frame && (
              <div className="absolute top-3 left-3 z-20 w-36 sm:w-44 rounded-lg border border-emerald-400/50 bg-black shadow-2xl overflow-hidden">
                <div className="flex items-center justify-between px-2 py-1 bg-black/85 text-[10px] font-mono text-emerald-300">
                  <span>A30 Ao Vivo</span>
                  <button
                    type="button"
                    onClick={() => setA30MirrorActive(false)}
                    className="text-slate-400 hover:text-white"
                    aria-label="Fechar tela do A30"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
                <div className="relative">
                  <img
                    src={a30Frame.dataUrl}
                    alt="Tela ao vivo do Galaxy A30"
                    onClick={handleScreenTap}
                    className="w-full h-auto cursor-crosshair select-none"
                  />
                  {tapFeedback && (
                    <span
                      className="absolute w-5 h-5 -ml-2.5 -mt-2.5 rounded-full border-2 border-emerald-400 bg-emerald-400/25 pointer-events-none animate-ping"
                      style={{ left: `${tapFeedback.xPct}%`, top: `${tapFeedback.yPct}%` }}
                    />
                  )}
                </div>
              </div>
            )}

            {/* User Webcam PiP */}
            <div
              className={`absolute bottom-16 right-4 z-20 rounded-lg border border-emerald-500/35 bg-black overflow-hidden transition-opacity ${
                call.cameraActive && showPipWebcam && call.sendAvatarInCall
                  ? 'w-36 sm:w-44 aspect-video opacity-100 pointer-events-auto'
                  : 'w-px h-px opacity-0 pointer-events-none'
              }`}
            >
              <video
                ref={call.videoRef}
                autoPlay
                playsInline
                muted
                className={`w-full h-full object-cover ${call.mirrorX ? '-scale-x-100' : ''}`}
              />
              <div className="absolute bottom-1 left-1.5 right-1.5 flex items-center justify-between text-[10px] font-mono text-slate-200 bg-black/65 px-1.5 py-0.5 rounded">
                <span>Sua Câmera</span>
                <span>{call.motionState.detected ? 'Track OK' : 'Aguardando'}</span>
              </div>
            </div>

            {call.cameraActive && call.motionState.handGestureLabel && !a30MirrorActive && (
              <div className="absolute top-3 left-3 z-20 px-3 py-1.5 rounded-md bg-black/70 border border-emerald-500/35 text-xs text-emerald-200 font-medium">
                {call.motionState.handGestureLabel}
              </div>
            )}

            {call.isAiSpeaking && (
              <div className="absolute top-3 right-3 z-20 px-3 py-1.5 rounded-md bg-black/75 border border-emerald-500/40 text-xs text-emerald-300 flex items-center gap-2">
                <Volume2 className="w-3.5 h-3.5" />
                <span>IA falando em tempo real</span>
              </div>
            )}

            <div className="absolute inset-x-0 bottom-0 z-10 bg-gradient-to-t from-black/85 via-black/45 to-transparent px-4 pt-10 pb-3.5">
              {latestSubtitle ? (
                <p className="text-xs sm:text-sm text-slate-100 leading-relaxed line-clamp-2">
                  <span className="font-mono text-emerald-300 mr-2">
                    {latestSubtitle.speaker === 'ai' ? 'A30:' : 'Você:'}
                  </span>
                  {latestSubtitle.text}
                </p>
              ) : (
                <p className="text-xs text-slate-300">
                  {call.cameraActive
                    ? 'Troque de avatar ao lado a qualquer instante — piscar, falar e movimentos de cabeça atualizam na hora sem interromper a chamada.'
                    : 'Clique em "Iniciar Chamada" (ou "Testar Câmera") para animar seu avatar com sua câmera e microfone.'}
                </p>
              )}
            </div>
          </div>

          {/* Primary Call Bar */}
          <div className="p-3.5 rounded-xl border border-emerald-500/20 bg-[#080D12] flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              {!isCallActive ? (
                <button
                  type="button"
                  onClick={() => void call.startCall()}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <PhoneCall className="w-4 h-4" />
                  <span>Iniciar Chamada</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={call.stopCall}
                  className="min-h-[44px] px-5 py-2 rounded-lg bg-rose-600 hover:bg-rose-500 text-sm font-semibold text-white flex items-center gap-2 transition-colors whitespace-nowrap shrink-0"
                >
                  <PhoneOff className="w-4 h-4" />
                  <span>Encerrar Chamada</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  if (call.cameraActive) {
                    call.stopPreviewAndCall();
                  } else {
                    void call.startPreviewOnly();
                  }
                }}
                className={`min-h-[44px] px-4 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 ${
                  call.cameraActive
                    ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
                    : 'border-slate-700 bg-[#05080D] text-slate-200 hover:border-emerald-500/40'
                }`}
              >
                {call.cameraActive ? (
                  <CameraOff className="w-4 h-4" />
                ) : (
                  <Camera className="w-4 h-4" />
                )}
                <span>{call.cameraActive ? 'Desligar Câmera' : 'Testar Câmera'}</span>
              </button>

              <button
                type="button"
                onClick={() => call.setMicMuted(!call.micMuted)}
                disabled={!call.cameraActive}
                className={`min-h-[44px] px-4 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 disabled:opacity-45 ${
                  call.micMuted
                    ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
                    : 'border-slate-700 bg-[#05080D] text-slate-200 hover:border-emerald-500/40'
                }`}
              >
                {call.micMuted ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                <span>{call.micMuted ? 'Microfone Mudo' : 'Microfone Ativo'}</span>
              </button>
            </div>

            {/* Real-time mid-call source toggle: Animated Avatar vs Real Camera */}
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#05080D] border border-slate-800 shrink-0">
              <button
                type="button"
                onClick={() => call.setSendAvatarInCall(true)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  call.sendAvatarInCall
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Usar Avatar (Ao Vivo)</span>
              </button>
              <button
                type="button"
                onClick={() => call.setSendAvatarInCall(false)}
                className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  !call.sendAvatarInCall
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Minha Câmera Real
              </button>
            </div>
          </div>
        </div>

        {/* Right 4 Cols: Real-time Avatar Switcher, Motion Readout, Optional WhatsApp A30 Dialer & Transcript */}
        <div className="lg:col-span-4 flex flex-col gap-4 min-w-0">
          {/* Avatar Selection & Custom Photo Upload */}
          <div className="p-4 rounded-xl border border-emerald-500/20 bg-[#080D12] space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-slate-100">Mudar Avatar em Tempo Real</h2>
                <p className="text-[11px] text-slate-400">Troca instantânea com transição suave</p>
              </div>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-emerald-500/30 bg-[#05080D] hover:border-emerald-400 text-xs font-medium text-emerald-300 flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Enviar Foto</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                onChange={handleUploadCustomAvatar}
                className="hidden"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              {avatars.map((av) => {
                const active = av.id === selectedAvatar.id && call.sendAvatarInCall;
                return (
                  <button
                    key={av.id}
                    type="button"
                    onClick={() => {
                      setSelectedAvatarId(av.id);
                      call.setSendAvatarInCall(true);
                    }}
                    className={`group rounded-lg overflow-hidden border text-left transition-colors ${
                      active
                        ? 'border-emerald-400 bg-emerald-500/10'
                        : 'border-slate-800 bg-[#05080D] hover:border-slate-600'
                    }`}
                  >
                    <div className="aspect-square w-full overflow-hidden bg-[#05080D]">
                      <img
                        src={av.src}
                        alt={av.label}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                      />
                    </div>
                    <div className="px-1.5 py-1 text-[11px] font-medium text-slate-200 truncate">
                      {av.label}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Expressivity Mode */}
            <div className="flex items-center gap-1 p-1 rounded-lg bg-[#05080D] border border-slate-800">
              <button
                type="button"
                onClick={() => call.setMirrorMode('mirror_all')}
                className={`flex-1 px-2.5 py-1.5 rounded text-[11px] font-medium transition-colors ${
                  call.mirrorMode === 'mirror_all'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Espelhar Você + IA
              </button>
              <button
                type="button"
                onClick={() => call.setMirrorMode('ai_voice_with_head')}
                className={`flex-1 px-2.5 py-1.5 rounded text-[11px] font-medium transition-colors ${
                  call.mirrorMode === 'ai_voice_with_head'
                    ? 'bg-emerald-600 text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Voz da IA + Cabeça
              </button>
            </div>
          </div>

          {/* Motion Telemetry Readout */}
          <div className="p-4 rounded-xl border border-emerald-500/20 bg-[#080D12] space-y-3">
            <div className="flex items-center justify-between text-xs">
              <h2 className="font-semibold text-slate-100">Rastreamento Facial 3D</h2>
              <span className="font-mono text-slate-400 tabular-nums">
                {call.cameraActive ? (call.motionState.detected ? 'Rosto Ativo' : 'Buscando') : 'Inativo'}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2.5 text-xs">
              <div className="p-2.5 rounded-lg bg-[#05080D] border border-slate-800/80">
                <div className="text-[11px] text-slate-400">Giro / Inclinação</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">
                  {Math.round(call.motionState.yaw * 45)}° / {Math.round(call.motionState.roll * 45)}°
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#05080D] border border-slate-800/80">
                <div className="text-[11px] text-slate-400">Boca / Voz IA</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">
                  {Math.round(call.motionState.jawOpen * 100)}% ·{' '}
                  {Math.round(call.aiAudioLevel * 100)}%
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#05080D] border border-slate-800/80">
                <div className="text-[11px] text-slate-400">Piscar (E / D)</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100">
                  {Math.round(call.motionState.blinkLeft * 100)}% /{' '}
                  {Math.round(call.motionState.blinkRight * 100)}%
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#05080D] border border-slate-800/80">
                <div className="text-[11px] text-slate-400">Mãos / Mic</div>
                <div className="mt-0.5 font-mono tabular-nums text-slate-100 truncate">
                  {call.motionState.leftHandRaised || call.motionState.rightHandRaised
                    ? 'Erguida'
                    : 'Repouso'}{' '}
                  · {Math.round(call.micLevel * 100)}%
                </div>
              </div>
            </div>
          </div>

          {/* Collapsible WhatsApp A30 Call Card (no separate tab) */}
          <div className="rounded-xl border border-emerald-500/20 bg-[#080D12] overflow-hidden">
            <button
              type="button"
              onClick={() => setWaPanelOpen((v) => !v)}
              className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-emerald-500/5 transition-colors"
            >
              <div className="flex items-center gap-2">
                <Smartphone className="w-4 h-4 text-emerald-400" />
                <span className="text-sm font-semibold text-slate-100">
                  Ligar no WhatsApp (Galaxy A30)
                </span>
              </div>
              {waPanelOpen ? (
                <ChevronUp className="w-4 h-4 text-slate-400" />
              ) : (
                <ChevronDown className="w-4 h-4 text-slate-400" />
              )}
            </button>

            {waPanelOpen && (
              <div className="px-4 pb-4 pt-1 space-y-2.5 border-t border-emerald-500/15">
                {!hostStatus.online ? (
                  <p className="text-xs text-amber-200/90">
                    Conecte o celular hospedeiro na aba Host para fazer chamadas pelo WhatsApp do A30.
                  </p>
                ) : (
                  <>
                    <input
                      type="text"
                      value={waContactInput}
                      onChange={(e) => setWaContactInput(e.target.value)}
                      placeholder="Nome ou número (ex: Ronaldo Técnico)"
                      className="w-full min-h-[38px] px-3 rounded-lg bg-[#05080D] border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-400"
                    />

                    {waContacts.length > 0 && (
                      <div className="flex flex-wrap gap-1.5 max-h-20 overflow-y-auto">
                        {waContacts.slice(0, 6).map((c) => (
                          <button
                            key={c.jid}
                            type="button"
                            onClick={() => setWaContactInput(c.name)}
                            className={`px-2 py-1 rounded text-[11px] border truncate max-w-[140px] ${
                              waContactInput === c.name
                                ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                                : 'border-slate-800 bg-[#05080D] text-slate-300'
                            }`}
                          >
                            {c.name}
                          </button>
                        ))}
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-1.5">
                      <button
                        type="button"
                        disabled={waCallBusy || !waContactInput.trim()}
                        onClick={() => void handleStartWhatsAppCall('video')}
                        className="min-h-[36px] px-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-[11px] font-semibold text-white flex items-center justify-center gap-1"
                      >
                        {waCallBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Video className="w-3.5 h-3.5" />}
                        <span>Vídeo</span>
                      </button>
                      <button
                        type="button"
                        disabled={waCallBusy || !waContactInput.trim()}
                        onClick={() => void handleStartWhatsAppCall('voz')}
                        className="min-h-[36px] px-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 hover:bg-emerald-500/20 disabled:opacity-45 text-[11px] font-semibold text-emerald-200 flex items-center justify-center gap-1"
                      >
                        <Phone className="w-3.5 h-3.5" />
                        <span>Voz</span>
                      </button>
                      <button
                        type="button"
                        disabled={waHangupBusy}
                        onClick={() => void handleHangupWhatsAppCall()}
                        className="min-h-[36px] px-2 rounded-lg border border-rose-500/35 bg-rose-500/10 hover:bg-rose-500/20 disabled:opacity-45 text-[11px] font-semibold text-rose-200 flex items-center justify-center gap-1"
                      >
                        <PhoneOff className="w-3.5 h-3.5" />
                        <span>Desligar</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => setA30MirrorActive((v) => !v)}
                        className="text-[11px] text-emerald-300 hover:text-emerald-200 flex items-center gap-1"
                      >
                        <MonitorSmartphone className="w-3.5 h-3.5" />
                        <span>{a30MirrorActive ? 'Ocultar Tela do A30' : 'Mostrar Tela do A30 no Canto'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void loadQuickContacts()}
                        className="text-[11px] text-slate-400 hover:text-slate-200 flex items-center gap-1"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Contatos</span>
                      </button>
                    </div>

                    {waCallError && <p className="text-[11px] text-rose-300">{waCallError}</p>}
                    {waCallSummary && <p className="text-[11px] text-emerald-300">{waCallSummary}</p>}
                  </>
                )}
              </div>
            )}
          </div>

          {/* Voice & Call Settings */}
          <div className="p-4 rounded-xl border border-emerald-500/20 bg-[#080D12] space-y-3">
            <h2 className="text-sm font-semibold text-slate-100">Voz e Configurações</h2>

            <div className="grid grid-cols-2 gap-2.5">
              <label className="block space-y-1 text-xs">
                <span className="text-slate-400">Voz da IA</span>
                <select
                  value={call.selectedVoice}
                  disabled={isCallActive}
                  onChange={(e) => call.setSelectedVoice(e.target.value)}
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#05080D] border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-400 disabled:opacity-60"
                >
                  {voices.map((v) => (
                    <option key={v.id} value={v.id}>
                      {v.display_name || v.id}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block space-y-1 text-xs">
                <span className="text-slate-400">Raciocínio</span>
                <select
                  value={call.thinkingMode}
                  disabled={isCallActive}
                  onChange={(e) =>
                    call.setThinkingMode(e.target.value as 'minimal' | 'low' | 'medium')
                  }
                  className="w-full min-h-[38px] px-2.5 rounded-lg bg-[#05080D] border border-slate-700 text-xs text-slate-100 focus:outline-none focus:border-emerald-400 disabled:opacity-60"
                >
                  <option value="minimal">Rápido (Tempo Real)</option>
                  <option value="low">Equilibrado (Low)</option>
                  <option value="medium">Detalhado (Medium)</option>
                </select>
              </label>
            </div>

            <label className="flex items-center justify-between gap-3 pt-1 cursor-pointer text-xs text-slate-300">
              <span>Vídeo proativo (IA observa e comenta quando útil)</span>
              <input
                type="checkbox"
                checked={call.proactiveVideo}
                disabled={isCallActive}
                onChange={(e) => call.setProactiveVideo(e.target.checked)}
                className="w-4 h-4 accent-emerald-500 rounded"
              />
            </label>
          </div>

          {/* Live Transcript & Quick Text Input */}
          <div className="flex-1 min-h-[200px] p-4 rounded-xl border border-emerald-500/20 bg-[#080D12] flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
                <Video className="w-4 h-4 text-emerald-400" />
                <span>Transcrição da Chamada</span>
              </div>
              {call.transcripts.length > 0 && (
                <button
                  type="button"
                  onClick={call.clearTranscripts}
                  title="Limpar transcrição"
                  className="p-1.5 rounded text-slate-400 hover:text-rose-300 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="flex-1 max-h-[200px] overflow-y-auto space-y-2 pr-1 text-xs">
              {call.transcripts.length === 0 ? (
                <div className="py-6 text-center text-slate-500">
                  As falas em tempo real da chamada aparecerão aqui.
                </div>
              ) : (
                call.transcripts.map((item) => (
                  <div
                    key={item.id}
                    className={`p-2 rounded-lg leading-relaxed ${
                      item.speaker === 'ai'
                        ? 'bg-emerald-500/10 text-emerald-100 border border-emerald-500/20'
                        : item.speaker === 'user'
                          ? 'bg-slate-800/70 text-slate-100'
                          : 'bg-[#05080D] text-slate-400 font-mono text-[11px]'
                    }`}
                  >
                    <span className="font-semibold mr-1.5">
                      {item.speaker === 'ai'
                        ? 'A30:'
                        : item.speaker === 'user'
                          ? 'Você:'
                          : 'Sistema:'}
                    </span>
                    <span>{item.text}</span>
                  </div>
                ))
              )}
              <div ref={transcriptEndRef} />
            </div>

            <form onSubmit={handleQuickSend} className="flex items-center gap-2 pt-1">
              <input
                type="text"
                value={quickText}
                disabled={call.connectionState !== 'connected'}
                onChange={(e) => setQuickText(e.target.value)}
                placeholder={
                  call.connectionState === 'connected'
                    ? 'Enviar mensagem na chamada...'
                    : 'Inicie a chamada para enviar texto'
                }
                className="flex-1 min-w-0 min-h-[38px] px-3 rounded-lg bg-[#05080D] border border-slate-700 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-emerald-400 disabled:opacity-50"
              />
              <button
                type="submit"
                disabled={call.connectionState !== 'connected' || !quickText.trim()}
                className="min-h-[38px] px-3 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-45 text-white flex items-center justify-center shrink-0 transition-colors"
                aria-label="Enviar mensagem na chamada"
              >
                <Send className="w-3.5 h-3.5" />
              </button>
            </form>
          </div>
        </div>
      </div>
    </div>
  );
};
