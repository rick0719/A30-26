import type { MotionMirrorState } from '../types/a30';
import type { AvatarFacialAnchors } from './avatarMeshRenderer';
import { DEFAULT_AVATAR_ANCHORS } from './avatarMeshRenderer';
import { installMediaPipeLogFilter } from './consoleNoiseFilter';

export const DEFAULT_MOTION_STATE: MotionMirrorState = {
  detected: false,
  engine: 'optical-fallback',
  yaw: 0,
  pitch: 0,
  roll: 0,
  offsetX: 0,
  offsetY: 0,
  scale: 1,
  blinkLeft: 0,
  blinkRight: 0,
  jawOpen: 0,
  smile: 0,
  browRaise: 0,
  gazeX: 0,
  gazeY: 0,
  mouthPucker: 0,
  cheekSquint: 0,
  leftHandRaised: false,
  rightHandRaised: false,
  leftHandPos: null,
  rightHandPos: null,
  handGestureLabel: null,
  confidence: 0,
};

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0 || 1e-5), 0, 1);
  return t * t * (3 - 2 * t);
}

function canUseWebGL2(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    return Boolean(canvas.getContext('webgl2'));
  } catch {
    return false;
  }
}

interface LandmarkPoint {
  x: number;
  y: number;
  z?: number;
}

interface FaceLandmarkerLike {
  detectForVideo: (
    video: HTMLVideoElement,
    timestampMs: number
  ) => {
    faceLandmarks?: Array<Array<LandmarkPoint>>;
    faceBlendshapes?: Array<{
      categories?: Array<{ categoryName: string; score: number }>;
    }>;
    facialTransformationMatrixes?: Array<{ data?: ArrayLike<number> }>;
  };
  detect?: (image: HTMLImageElement) => {
    faceLandmarks?: Array<Array<LandmarkPoint>>;
  };
  close?: () => void;
}

interface HandLandmarkerLike {
  detectForVideo: (
    video: HTMLVideoElement,
    timestampMs: number
  ) => {
    landmarks?: Array<Array<LandmarkPoint>>;
  };
  close?: () => void;
}

function computeRawEAR(
  landmarks: LandmarkPoint[],
  outerIdx: number,
  innerIdx: number,
  topIdxA: number,
  bottomIdxA: number,
  topIdxB: number,
  bottomIdxB: number
): number | null {
  const outer = landmarks[outerIdx];
  const inner = landmarks[innerIdx];
  const topA = landmarks[topIdxA];
  const botA = landmarks[bottomIdxA];
  const topB = landmarks[topIdxB];
  const botB = landmarks[bottomIdxB];
  if (!outer || !inner || !topA || !botA || !topB || !botB) return null;
  const horiz = Math.max(0.008, Math.hypot(inner.x - outer.x, inner.y - outer.y));
  const vertA = Math.hypot(botA.x - topA.x, botA.y - topA.y);
  const vertB = Math.hypot(botB.x - topB.x, botB.y - topB.y);
  return ((vertA + vertB) * 0.5) / horiz;
}

let portraitImageLandmarkerPromise: Promise<FaceLandmarkerLike | null> | null = null;
const detectedPortraitAnchorCache = new WeakMap<HTMLImageElement, AvatarFacialAnchors>();

async function getPortraitImageLandmarker(): Promise<FaceLandmarkerLike | null> {
  if (portraitImageLandmarkerPromise) return portraitImageLandmarkerPromise;
  portraitImageLandmarkerPromise = (async () => {
    try {
      installMediaPipeLogFilter();
      const vision = await import('@mediapipe/tasks-vision');
      const { FilesetResolver, FaceLandmarker } = vision;
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      const detector = (await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: {
          modelAssetPath:
            'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
          delegate: 'CPU',
        },
        runningMode: 'IMAGE',
        numFaces: 1,
      })) as unknown as FaceLandmarkerLike;
      return detector;
    } catch {
      return null;
    }
  })();
  return portraitImageLandmarkerPromise;
}

export async function detectPortraitFaceAnchors(
  img: HTMLImageElement
): Promise<AvatarFacialAnchors> {
  const cached = detectedPortraitAnchorCache.get(img);
  if (cached) return cached;
  if (!img.complete || img.naturalWidth === 0) return DEFAULT_AVATAR_ANCHORS;

  try {
    const detector = await getPortraitImageLandmarker();
    if (detector?.detect) {
      const res = detector.detect(img);
      const lm = res.faceLandmarks?.[0];
      if (lm && lm.length > 386) {
        const leftOuter = lm[33];
        const leftInner = lm[133];
        const leftTop = lm[159];
        const leftBot = lm[145];

        const rightOuter = lm[263];
        const rightInner = lm[362];
        const rightTop = lm[386];
        const rightBot = lm[374];

        const leftBrow = lm[105];
        const rightBrow = lm[334];
        const noseTip = lm[1] || lm[4];

        const mouthL = lm[61];
        const mouthR = lm[291];
        const lipTop = lm[13];
        const lipBot = lm[14];
        const chin = lm[152];

        const eyeWidthL = Math.abs(leftInner.x - leftOuter.x);
        const eyeWidthR = Math.abs(rightOuter.x - rightInner.x);

        const anchors: AvatarFacialAnchors = {
          leftEyeU: (leftOuter.x + leftInner.x) * 0.5,
          leftEyeV: (leftTop.y + leftBot.y) * 0.5,
          rightEyeU: (rightOuter.x + rightInner.x) * 0.5,
          rightEyeV: (rightTop.y + rightBot.y) * 0.5,
          eyeHalfW: clamp((eyeWidthL + eyeWidthR) * 0.28, 0.025, 0.065),
          browV: (leftBrow.y + rightBrow.y) * 0.5,
          noseU: noseTip ? noseTip.x : 0.5,
          noseV: noseTip ? noseTip.y : 0.47,
          mouthU: (mouthL.x + mouthR.x) * 0.5,
          mouthV: (lipTop.y + lipBot.y) * 0.5,
          mouthHalfW: clamp(Math.abs(mouthR.x - mouthL.x) * 0.52, 0.045, 0.115),
          chinV: chin ? chin.y : 0.68,
        };
        detectedPortraitAnchorCache.set(img, anchors);
        return anchors;
      }
    }
  } catch {
    // Stylized/non-photoreal portraits smoothly fall back to calibrated default anchors
  }
  detectedPortraitAnchorCache.set(img, DEFAULT_AVATAR_ANCHORS);
  return DEFAULT_AVATAR_ANCHORS;
}

export class RealtimeMotionTracker {
  private faceLandmarker: FaceLandmarkerLike | null = null;
  private handLandmarker: HandLandmarkerLike | null = null;
  private mediapipeReady = false;
  private mediapipeLoading = false;
  private mediapipeFailed = false;
  private state: MotionMirrorState = { ...DEFAULT_MOTION_STATE };
  private lastSampleTs = 0;

  // Adaptive per-user rest eye baseline for ultra-clean blinking across all face shapes
  private openEarBaselineL = 0.28;
  private openEarBaselineR = 0.28;
  private earSamplesCount = 0;

  // Optical-flow fallback buffers (80x60 grayscale)
  private offCanvas: HTMLCanvasElement | null = null;
  private offCtx: CanvasRenderingContext2D | null = null;
  private prevFrame: Uint8Array | null = null;
  private neutralCenter = { x: 0.5, y: 0.46, spread: 0.25 };

  async initMediaPipe(): Promise<void> {
    if (this.mediapipeReady || this.mediapipeLoading || this.mediapipeFailed) return;
    this.mediapipeLoading = true;
    installMediaPipeLogFilter();
    try {
      const vision = await import('@mediapipe/tasks-vision');
      const { FilesetResolver, FaceLandmarker, HandLandmarker } = vision;
      const fileset = await FilesetResolver.forVisionTasks('/mediapipe/wasm');
      const preferGpu = canUseWebGL2();

      const createFace = async (delegate: 'GPU' | 'CPU') =>
        (await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task',
            delegate,
          },
          runningMode: 'VIDEO',
          numFaces: 1,
          outputFaceBlendshapes: true,
          outputFacialTransformationMatrixes: true,
        })) as unknown as FaceLandmarkerLike;

      if (preferGpu) {
        try {
          this.faceLandmarker = await createFace('GPU');
        } catch {
          this.faceLandmarker = await createFace('CPU');
        }
      } else {
        this.faceLandmarker = await createFace('CPU');
      }

      const createHand = async (delegate: 'GPU' | 'CPU') =>
        (await HandLandmarker.createFromOptions(fileset, {
          baseOptions: {
            modelAssetPath:
              'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task',
            delegate,
          },
          runningMode: 'VIDEO',
          numHands: 2,
        })) as unknown as HandLandmarkerLike;

      try {
        this.handLandmarker = await createHand(preferGpu ? 'GPU' : 'CPU');
      } catch {
        try {
          this.handLandmarker = preferGpu ? await createHand('CPU') : null;
        } catch {
          this.handLandmarker = null;
        }
      }

      this.mediapipeReady = Boolean(this.faceLandmarker);
    } catch {
      this.mediapipeFailed = true;
    } finally {
      this.mediapipeLoading = false;
    }
  }

  private ensureFallbackCanvas(): CanvasRenderingContext2D | null {
    if (typeof document === 'undefined') return null;
    if (!this.offCanvas) {
      this.offCanvas = document.createElement('canvas');
      this.offCanvas.width = 80;
      this.offCanvas.height = 60;
      this.offCtx = this.offCanvas.getContext('2d', { willReadFrequently: true });
    }
    return this.offCtx;
  }

  updateFromVideo(video: HTMLVideoElement, mirrorX = true, micLevel = 0): MotionMirrorState {
    if (video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return this.state;
    }

    const now = performance.now();
    if (now - this.lastSampleTs < 24) {
      return this.state;
    }
    this.lastSampleTs = now;

    if (this.mediapipeReady && this.faceLandmarker) {
      try {
        return this.sampleWithMediaPipe(video, now, mirrorX, micLevel);
      } catch {
        // fallback seamlessly if video frame throws
      }
    }

    return this.sampleWithOpticalFallback(video, mirrorX, micLevel, now);
  }

  private sampleWithMediaPipe(
    video: HTMLVideoElement,
    nowMs: number,
    mirrorX: boolean,
    micLevel: number
  ): MotionMirrorState {
    const faceRes = this.faceLandmarker!.detectForVideo(video, nowMs);
    const landmarks = faceRes.faceLandmarks?.[0];

    let targetYaw = 0;
    let targetPitch = 0;
    let targetRoll = 0;
    let targetOffsetX = 0;
    let targetOffsetY = 0;
    let targetScale = 1;
    let targetBlinkL = 0;
    let targetBlinkR = 0;
    let targetJaw = 0;
    let targetSmile = 0;
    let targetBrow = 0;
    let targetGazeX = 0;
    let targetGazeY = 0;
    let targetPucker = 0;
    let targetCheek = 0;
    let detected = false;

    if (landmarks && landmarks.length > 386) {
      detected = true;
      const nose = landmarks[1] || landmarks[4];
      const leftEye = landmarks[33];
      const rightEye = landmarks[263];
      const topHead = landmarks[10];
      const chin = landmarks[152];

      const rawCenterX = nose ? nose.x : 0.5;
      const rawCenterY = nose ? nose.y : 0.48;
      const dir = mirrorX ? -1 : 1;

      targetOffsetX = clamp((rawCenterX - 0.5) * 1.45 * dir, -0.55, 0.55);
      targetOffsetY = clamp((rawCenterY - 0.48) * 1.35, -0.45, 0.45);

      if (leftEye && rightEye) {
        const dx = rightEye.x - leftEye.x;
        const dy = rightEye.y - leftEye.y;
        const eyeDist = Math.hypot(dx, dy);
        targetScale = clamp(eyeDist / 0.145, 0.86, 1.22);
        targetRoll = clamp(Math.atan2(dy, dx) * dir, -0.55, 0.55);
      }

      const mat = faceRes.facialTransformationMatrixes?.[0]?.data;
      if (mat && mat.length >= 11) {
        const r02 = Number(mat[8] || 0);
        const r12 = Number(mat[9] || 0);
        const r22 = Number(mat[10] || 1);
        const rawYaw = Math.atan2(r02, Math.max(0.05, r22));
        const rawPitch = Math.atan2(-r12, Math.hypot(r02, r22));
        targetYaw = clamp(rawYaw * 1.35 * dir, -0.65, 0.65);
        targetPitch = clamp(rawPitch * 1.25, -0.55, 0.55);
      } else if (leftEye && rightEye && nose && topHead && chin) {
        const midX = (leftEye.x + rightEye.x) * 0.5;
        const eyeSpan = Math.max(0.05, Math.abs(rightEye.x - leftEye.x));
        targetYaw = clamp(((nose.x - midX) / eyeSpan) * 1.8 * dir, -0.6, 0.6);
        const faceH = Math.max(0.08, chin.y - topHead.y);
        const midY = (topHead.y + chin.y) * 0.5;
        targetPitch = clamp(((nose.y - midY) / faceH) * 2.2, -0.5, 0.5);
      }

      const cats = faceRes.faceBlendshapes?.[0]?.categories || [];
      const bs: Record<string, number> = {};
      for (const c of cats) {
        bs[c.categoryName] = c.score;
      }

      // Adaptive EAR baseline calibration + blendshape fusion
      const earL = computeRawEAR(landmarks, 33, 133, 160, 144, 158, 153);
      const earR = computeRawEAR(landmarks, 263, 362, 385, 380, 387, 373);
      if (earL !== null && earR !== null) {
        if (this.earSamplesCount < 20 && earL > 0.17 && earR > 0.17) {
          this.openEarBaselineL = lerp(this.openEarBaselineL, earL, 0.25);
          this.openEarBaselineR = lerp(this.openEarBaselineR, earR, 0.25);
          this.earSamplesCount += 1;
        } else {
          if (earL > this.openEarBaselineL * 0.9 && (bs.eyeBlinkLeft ?? 0) < 0.18) {
            this.openEarBaselineL = lerp(this.openEarBaselineL, earL, 0.04);
          }
          if (earR > this.openEarBaselineR * 0.9 && (bs.eyeBlinkRight ?? 0) < 0.18) {
            this.openEarBaselineR = lerp(this.openEarBaselineR, earR, 0.04);
          }
        }
      }

      const geoBlinkL =
        earL !== null
          ? smoothstep(this.openEarBaselineL * 0.8, this.openEarBaselineL * 0.42, earL)
          : 0;
      const geoBlinkR =
        earR !== null
          ? smoothstep(this.openEarBaselineR * 0.8, this.openEarBaselineR * 0.42, earR)
          : 0;

      const bsBlinkL = smoothstep(0.14, 0.58, bs.eyeBlinkLeft ?? 0);
      const bsBlinkR = smoothstep(0.14, 0.58, bs.eyeBlinkRight ?? 0);

      targetBlinkL = clamp(Math.max(bsBlinkL, geoBlinkL), 0, 1);
      targetBlinkR = clamp(Math.max(bsBlinkR, geoBlinkR), 0, 1);
      if (mirrorX) {
        const tmp = targetBlinkL;
        targetBlinkL = targetBlinkR;
        targetBlinkR = tmp;
      }

      // Expressive mouth / jaw opening (blendshape + inner lip aperture + real-time voice mic envelope)
      const upperLip = landmarks[13];
      const lowerLip = landmarks[14];
      const faceHeight = topHead && chin ? Math.max(0.1, chin.y - topHead.y) : 0.35;
      const geoLipOpen =
        upperLip && lowerLip
          ? clamp((Math.abs(lowerLip.y - upperLip.y) / faceHeight - 0.012) * 10.5, 0, 1)
          : 0;
      const blendJaw = clamp(((bs.jawOpen ?? 0) - 0.02) * 2.35, 0, 1);
      targetJaw = clamp(Math.max(blendJaw, geoLipOpen, micLevel * 0.82), 0, 1);

      targetSmile = clamp(
        ((bs.mouthSmileLeft ?? 0) + (bs.mouthSmileRight ?? 0)) * 0.72,
        0,
        1
      );
      targetPucker = clamp(
        Math.max(bs.mouthPucker ?? 0, bs.mouthFunnel ?? 0) * 1.15,
        0,
        1
      );
      targetCheek = clamp(
        ((bs.cheekSquintLeft ?? 0) + (bs.cheekSquintRight ?? 0)) * 0.65,
        0,
        1
      );
      targetBrow = clamp(
        Math.max(
          bs.browInnerUp ?? 0,
          ((bs.browOuterUpLeft ?? 0) + (bs.browOuterUpRight ?? 0)) * 0.5
        ) * 1.4,
        0,
        1
      );

      // Subtle eye gaze vector
      const lookLeft = ((bs.eyeLookOutLeft ?? 0) + (bs.eyeLookInRight ?? 0)) * 0.5;
      const lookRight = ((bs.eyeLookInLeft ?? 0) + (bs.eyeLookOutRight ?? 0)) * 0.5;
      const lookUp = ((bs.eyeLookUpLeft ?? 0) + (bs.eyeLookUpRight ?? 0)) * 0.5;
      const lookDown = ((bs.eyeLookDownLeft ?? 0) + (bs.eyeLookDownRight ?? 0)) * 0.5;
      targetGazeX = clamp((lookRight - lookLeft) * (mirrorX ? -1 : 1), -1, 1);
      targetGazeY = clamp(lookDown - lookUp, -1, 1);
    }

    let leftHandRaised = false;
    let rightHandRaised = false;
    let leftHandPos: { x: number; y: number } | null = null;
    let rightHandPos: { x: number; y: number } | null = null;
    let handGestureLabel: string | null = null;

    if (this.handLandmarker) {
      try {
        const handRes = this.handLandmarker.detectForVideo(video, nowMs);
        const hands = handRes.landmarks || [];
        for (const hand of hands) {
          const wrist = hand[0];
          const middleTip = hand[12];
          const indexTip = hand[8];
          if (!wrist) continue;
          const vx = mirrorX ? 1 - wrist.x : wrist.x;
          const vy = wrist.y;
          if (vy >= 0.78) continue;

          if (vx < 0.5) {
            leftHandRaised = true;
            leftHandPos = { x: clamp(vx, 0.05, 0.95), y: clamp(vy, 0.08, 0.92) };
          } else {
            rightHandRaised = true;
            rightHandPos = { x: clamp(vx, 0.05, 0.95), y: clamp(vy, 0.08, 0.92) };
          }

          if (middleTip && indexTip && middleTip.y < wrist.y - 0.12 && indexTip.y < wrist.y - 0.1) {
            handGestureLabel = 'Mão levantada / Aceno detectado';
          }
        }
        if ((leftHandRaised || rightHandRaised) && !handGestureLabel) {
          handGestureLabel =
            leftHandRaised && rightHandRaised ? 'Ambas as mãos erguidas' : 'Gesto de mão detectado';
        }
      } catch {
        // ignore occasional hand frame failure
      }
    }

    const alpha = detected ? 0.36 : 0.1;
    const jawAlpha = targetJaw > this.state.jawOpen ? 0.75 : 0.36;
    const blinkAlphaL = targetBlinkL > this.state.blinkLeft ? 0.85 : 0.55;
    const blinkAlphaR = targetBlinkR > this.state.blinkRight ? 0.85 : 0.55;

    this.state = {
      detected,
      engine: 'mediapipe',
      yaw: lerp(this.state.yaw, targetYaw, alpha),
      pitch: lerp(this.state.pitch, targetPitch, alpha),
      roll: lerp(this.state.roll, targetRoll, alpha),
      offsetX: lerp(this.state.offsetX, targetOffsetX, alpha),
      offsetY: lerp(this.state.offsetY, targetOffsetY, alpha),
      scale: lerp(this.state.scale, targetScale, 0.25),
      blinkLeft: lerp(this.state.blinkLeft, targetBlinkL, blinkAlphaL),
      blinkRight: lerp(this.state.blinkRight, targetBlinkR, blinkAlphaR),
      jawOpen: lerp(this.state.jawOpen, targetJaw, jawAlpha),
      smile: lerp(this.state.smile, targetSmile, 0.35),
      browRaise: lerp(this.state.browRaise, targetBrow, 0.35),
      gazeX: lerp(this.state.gazeX ?? 0, targetGazeX, 0.35),
      gazeY: lerp(this.state.gazeY ?? 0, targetGazeY, 0.35),
      mouthPucker: lerp(this.state.mouthPucker ?? 0, targetPucker, 0.4),
      cheekSquint: lerp(this.state.cheekSquint ?? 0, targetCheek, 0.35),
      leftHandRaised,
      rightHandRaised,
      leftHandPos,
      rightHandPos,
      handGestureLabel,
      confidence: detected ? 0.96 : 0.1,
    };

    return this.state;
  }

  private sampleWithOpticalFallback(
    video: HTMLVideoElement,
    mirrorX: boolean,
    micLevel: number,
    nowMs: number
  ): MotionMirrorState {
    const ctx = this.ensureFallbackCanvas();
    if (!ctx) return this.state;
    const w = 80;
    const h = 60;
    ctx.drawImage(video, 0, 0, w, h);
    const img = ctx.getImageData(0, 0, w, h).data;
    const luma = new Uint8Array(w * h);

    for (let i = 0, p = 0; i < img.length; i += 4, p++) {
      luma[p] = (img[i] * 77 + img[i + 1] * 150 + img[i + 2] * 29) >> 8;
    }

    let sumW = 0;
    let sumX = 0;
    let sumY = 0;
    let leftEnergy = 0;
    let rightEnergy = 0;
    let lowerCenterEnergy = 0;

    if (this.prevFrame) {
      for (let y = 4; y < h - 4; y++) {
        for (let x = 4; x < w - 4; x++) {
          const idx = y * w + x;
          const diff = Math.abs(luma[idx] - this.prevFrame[idx]);
          if (diff > 10) {
            sumW += diff;
            sumX += (x / w) * diff;
            sumY += (y / h) * diff;
            if (x < w * 0.45) leftEnergy += diff;
            if (x > w * 0.55) rightEnergy += diff;
            if (y > h * 0.48 && y < h * 0.72 && x > w * 0.34 && x < w * 0.66) {
              lowerCenterEnergy += diff;
            }
          }
        }
      }
    }

    this.prevFrame = luma;

    const phase = ((nowMs * 0.001) % 3.6) / 3.6;
    const fallbackBlink = phase > 0.935 ? Math.sin(((phase - 0.935) / 0.065) * Math.PI) : 0;
    const mouthFromMic = clamp(micLevel * 1.45, 0, 1);

    if (sumW > 1100) {
      const cx = sumX / sumW;
      const cy = sumY / sumW;
      this.neutralCenter.x = lerp(this.neutralCenter.x, cx, 0.04);
      this.neutralCenter.y = lerp(this.neutralCenter.y, cy, 0.04);

      const dir = mirrorX ? -1 : 1;
      const dx = clamp((cx - 0.5) * 1.15 * dir, -0.45, 0.45);
      const dy = clamp((cy - 0.48) * 1.0, -0.38, 0.38);
      const asym = clamp(((rightEnergy - leftEnergy) / (sumW + 1)) * 1.1 * dir, -0.45, 0.45);
      const mouthMotion = clamp(Math.max(lowerCenterEnergy / 2800, mouthFromMic), 0, 0.95);

      this.state = {
        ...this.state,
        detected: true,
        engine: 'optical-fallback',
        offsetX: lerp(this.state.offsetX, dx, 0.28),
        offsetY: lerp(this.state.offsetY, dy, 0.28),
        yaw: lerp(this.state.yaw, dx * 0.8 + asym * 0.4, 0.28),
        pitch: lerp(this.state.pitch, dy * 0.75, 0.28),
        roll: lerp(this.state.roll, asym * 0.45, 0.22),
        blinkLeft: lerp(this.state.blinkLeft, fallbackBlink, 0.65),
        blinkRight: lerp(this.state.blinkRight, fallbackBlink, 0.65),
        jawOpen: lerp(this.state.jawOpen, mouthMotion, 0.55),
        confidence: 0.62,
      };
    } else {
      this.state = {
        ...this.state,
        detected: true,
        engine: 'optical-fallback',
        offsetX: lerp(this.state.offsetX, 0, 0.06),
        offsetY: lerp(this.state.offsetY, 0, 0.06),
        yaw: lerp(this.state.yaw, 0, 0.06),
        pitch: lerp(this.state.pitch, 0, 0.06),
        roll: lerp(this.state.roll, 0, 0.06),
        blinkLeft: lerp(this.state.blinkLeft, fallbackBlink, 0.65),
        blinkRight: lerp(this.state.blinkRight, fallbackBlink, 0.65),
        jawOpen: lerp(this.state.jawOpen, mouthFromMic, 0.5),
        confidence: 0.45,
      };
    }

    return this.state;
  }

  getLatestState(): MotionMirrorState {
    return this.state;
  }

  dispose(): void {
    try {
      this.faceLandmarker?.close?.();
    } catch {
      // ignore
    }
    try {
      this.handLandmarker?.close?.();
    } catch {
      // ignore
    }
    this.faceLandmarker = null;
    this.handLandmarker = null;
    this.mediapipeReady = false;
    this.prevFrame = null;
  }
}
