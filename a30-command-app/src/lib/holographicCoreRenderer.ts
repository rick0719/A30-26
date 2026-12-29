import type { MotionMirrorState, VideoCallConnectionState } from '../types/a30';

export interface HolographicCoreRenderOptions {
  connectionState: VideoCallConnectionState;
  interactionStatus: 'IDLE' | 'IN_PROGRESS';
  isAiSpeaking: boolean;
  aiAudioLevel: number;
  micLevel: number;
  aiBands?: Float32Array | null;
  micBands?: Float32Array | null;
  motion: MotionMirrorState;
  timeSec: number;
  visionLabel?: string;
}

interface CorePalette {
  primaryRgb: string;
  secondaryRgb: string;
  glowRgb: string;
}

function getCorePalette(
  connectionState: VideoCallConnectionState,
  interactionStatus: 'IDLE' | 'IN_PROGRESS',
  isAiSpeaking: boolean
): CorePalette {
  if (connectionState === 'error') {
    return {
      primaryRgb: '248, 113, 113',
      secondaryRgb: '239, 68, 68',
      glowRgb: '220, 38, 38',
    };
  }
  if (interactionStatus === 'IN_PROGRESS') {
    return {
      primaryRgb: '251, 191, 36',
      secondaryRgb: '245, 158, 11',
      glowRgb: '217, 119, 6',
    };
  }
  if (connectionState === 'connected' || connectionState === 'connecting' || isAiSpeaking) {
    return {
      primaryRgb: '34, 211, 238',
      secondaryRgb: '16, 185, 129',
      glowRgb: '6, 182, 212',
    };
  }
  return {
    primaryRgb: '52, 211, 153',
    secondaryRgb: '16, 185, 129',
    glowRgb: '5, 150, 105',
  };
}

// Persistent spherical lattice nodes for 3D depth-projected particle core
const LATTICE_POINTS: Array<{ theta: number; phi: number; layer: number }> = [];
const RING_COUNT = 7;
for (let r = 0; r < RING_COUNT; r++) {
  const phi = ((r + 0.5) / RING_COUNT) * Math.PI;
  const count = Math.max(8, Math.round(Math.sin(phi) * 26));
  for (let c = 0; c < count; c++) {
    const theta = (c / count) * Math.PI * 2;
    LATTICE_POINTS.push({ theta, phi, layer: r % 2 });
  }
}

export function renderHolographicCoreCanvas(
  canvas: HTMLCanvasElement,
  opts: HolographicCoreRenderOptions
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const cx = w * 0.5 + opts.motion.yaw * 28;
  const cy = h * 0.47 + opts.motion.pitch * 22;
  const minDim = Math.min(w, h);
  const baseRadius = minDim * 0.21;

  const palette = getCorePalette(
    opts.connectionState,
    opts.interactionStatus,
    opts.isAiSpeaking
  );

  const aiEnergy = Math.min(1, opts.aiAudioLevel * 1.45);
  const micEnergy = Math.min(1, opts.micLevel * 1.35);
  const combinedEnergy = Math.min(1, Math.max(aiEnergy, micEnergy * 0.8));

  // 1. Deep Studio Obsidian Canvas & Subtle Precision Grid
  ctx.fillStyle = '#04070C';
  ctx.fillRect(0, 0, w, h);

  const bgAura = ctx.createRadialGradient(cx, cy, baseRadius * 0.2, cx, cy, minDim * 0.68);
  bgAura.addColorStop(0, `rgba(${palette.glowRgb}, ${0.14 + combinedEnergy * 0.16})`);
  bgAura.addColorStop(0.45, `rgba(${palette.secondaryRgb}, 0.045)`);
  bgAura.addColorStop(1, 'rgba(4, 7, 12, 0)');
  ctx.fillStyle = bgAura;
  ctx.fillRect(0, 0, w, h);

  // Subtle architectural grid lines
  ctx.save();
  ctx.strokeStyle = `rgba(${palette.primaryRgb}, 0.045)`;
  ctx.lineWidth = 1;
  const step = 48;
  for (let gx = (w * 0.5) % step; gx < w; gx += step) {
    ctx.beginPath();
    ctx.moveTo(gx, 0);
    ctx.lineTo(gx, h);
    ctx.stroke();
  }
  for (let gy = (h * 0.5) % step; gy < h; gy += step) {
    ctx.beginPath();
    ctx.moveTo(0, gy);
    ctx.lineTo(w, gy);
    ctx.stroke();
  }
  ctx.restore();

  // 2. Outer Calibration Compass Ring (subtle parallax with user head roll/yaw)
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(opts.motion.roll * 0.35 + opts.timeSec * 0.06);

  const outerR = baseRadius * 1.62;
  ctx.strokeStyle = `rgba(${palette.primaryRgb}, 0.18)`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, 0, outerR, 0, Math.PI * 2);
  ctx.stroke();

  const tickCount = 60;
  for (let i = 0; i < tickCount; i++) {
    const ang = (i / tickCount) * Math.PI * 2;
    const isMajor = i % 5 === 0;
    const r0 = outerR - (isMajor ? 9 : 4);
    const r1 = outerR + (isMajor ? 3 : 0);
    ctx.strokeStyle = isMajor
      ? `rgba(${palette.primaryRgb}, 0.45)`
      : `rgba(${palette.primaryRgb}, 0.16)`;
    ctx.beginPath();
    ctx.moveTo(Math.cos(ang) * r0, Math.sin(ang) * r0);
    ctx.lineTo(Math.cos(ang) * r1, Math.sin(ang) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // 3. Dual-Spectrum Reactive Corona (64 Harmonic Frequency Bars)
  ctx.save();
  ctx.translate(cx, cy);
  const bars = 64;
  const ringR = baseRadius * 1.24;
  const aiBands = opts.aiBands;
  const micBands = opts.micBands;

  for (let i = 0; i < bars; i++) {
    const frac = i / bars;
    const ang = frac * Math.PI * 2 - Math.PI * 0.5;
    const bandIdx = Math.floor((i % (bars / 2)) / (bars / 2) * (aiBands?.length || 16));

    const aiBin = aiBands && aiBands.length > 0 ? aiBands[bandIdx % aiBands.length] : 0;
    const micBin = micBands && micBands.length > 0 ? micBands[bandIdx % micBands.length] : 0;

    const harmonicWave =
      Math.sin(ang * 4 + opts.timeSec * 3.8) * 0.5 +
      Math.cos(ang * 7 - opts.timeSec * 2.4) * 0.5;

    const amp =
      4 +
      (aiBin * 0.9 + aiEnergy * 0.55) * baseRadius * 0.48 +
      (micBin * 0.65 + micEnergy * 0.35) * baseRadius * 0.3 +
      Math.max(0, harmonicWave) * (2 + combinedEnergy * 8);

    const x0 = Math.cos(ang) * ringR;
    const y0 = Math.sin(ang) * ringR;
    const x1 = Math.cos(ang) * (ringR + amp);
    const y1 = Math.sin(ang) * (ringR + amp);

    const isMicDominant = micEnergy > aiEnergy * 1.15 && micEnergy > 0.08;
    ctx.strokeStyle = isMicDominant
      ? `rgba(251, 191, 36, ${0.35 + Math.min(0.6, amp / 48)})`
      : `rgba(${palette.primaryRgb}, ${0.32 + Math.min(0.65, amp / 48)})`;
    ctx.lineWidth = 2.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(x0, y0);
    ctx.lineTo(x1, y1);
    ctx.stroke();
  }
  ctx.restore();

  // 4. Inner Elliptical Orbitals
  ctx.save();
  ctx.translate(cx, cy);
  for (let orb = 0; orb < 2; orb++) {
    ctx.save();
    const tilt = orb === 0 ? 0.42 + opts.motion.yaw * 0.3 : -0.48 - opts.motion.pitch * 0.3;
    ctx.rotate(tilt + opts.timeSec * (orb === 0 ? 0.22 : -0.18));
    ctx.scale(1, 0.36);
    ctx.strokeStyle = `rgba(${orb === 0 ? palette.primaryRgb : palette.secondaryRgb}, ${
      0.24 + combinedEnergy * 0.35
    })`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(0, 0, baseRadius * (1.16 + orb * 0.14 + combinedEnergy * 0.08), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }
  ctx.restore();

  // 5. 3D Projected Neural Lattice Sphere
  ctx.save();
  ctx.translate(cx, cy);

  const coreGlow = ctx.createRadialGradient(0, 0, 4, 0, 0, baseRadius * 0.92);
  coreGlow.addColorStop(0, `rgba(${palette.primaryRgb}, ${0.28 + combinedEnergy * 0.35})`);
  coreGlow.addColorStop(0.55, `rgba(${palette.secondaryRgb}, ${0.12 + combinedEnergy * 0.16})`);
  coreGlow.addColorStop(1, 'rgba(4, 7, 12, 0)');
  ctx.fillStyle = coreGlow;
  ctx.beginPath();
  ctx.arc(0, 0, baseRadius * 0.95, 0, Math.PI * 2);
  ctx.fill();

  const spinY = opts.timeSec * (0.45 + combinedEnergy * 0.85) + opts.motion.yaw * 0.9;
  const spinX = 0.28 + opts.motion.pitch * 0.6 + Math.sin(opts.timeSec * 0.5) * 0.12;
  const cosY = Math.cos(spinY);
  const sinY = Math.sin(spinY);
  const cosX = Math.cos(spinX);
  const sinX = Math.sin(spinX);

  const projected: Array<{ x: number; y: number; z: number; alpha: number; size: number }> = [];
  for (let i = 0; i < LATTICE_POINTS.length; i++) {
    const pt = LATTICE_POINTS[i];
    const pulseDisp =
      1 +
      Math.sin(pt.phi * 5 - opts.timeSec * 5.2 + pt.theta * 2) *
        (0.025 + combinedEnergy * 0.17);
    const r = baseRadius * 0.84 * pulseDisp;

    const sx = r * Math.sin(pt.phi) * Math.cos(pt.theta);
    const sy = r * Math.cos(pt.phi);
    const sz = r * Math.sin(pt.phi) * Math.sin(pt.theta);

    // Rotate Y then X
    const x1 = sx * cosY + sz * sinY;
    const z1 = -sx * sinY + sz * cosY;
    const y2 = sy * cosX - z1 * sinX;
    const z2 = sy * sinX + z1 * cosX;

    const depthNorm = (z2 / (baseRadius * 1.1) + 1) * 0.5;
    const persp = 1 / (1 - z2 / (baseRadius * 3.8));
    projected.push({
      x: x1 * persp,
      y: y2 * persp,
      z: z2,
      alpha: 0.18 + Math.max(0, Math.min(0.82, depthNorm * 0.78)),
      size: 1.3 + Math.max(0, depthNorm * 2.1) + combinedEnergy * 1.1,
    });
  }

  projected.sort((a, b) => a.z - b.z);
  for (const p of projected) {
    ctx.fillStyle = `rgba(${palette.primaryRgb}, ${p.alpha})`;
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
    ctx.fill();
  }

  // Central Harmonic Waveform Ribbon inside the core
  ctx.beginPath();
  const waveSpan = baseRadius * 1.28;
  const samples = 44;
  for (let s = 0; s <= samples; s++) {
    const u = s / samples;
    const x = (u - 0.5) * waveSpan;
    const env = Math.sin(u * Math.PI);
    const y =
      Math.sin(u * Math.PI * 5 + opts.timeSec * 9.5) *
      env *
      (3 + combinedEnergy * baseRadius * 0.32);
    if (s === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = `rgba(236, 254, 255, ${0.45 + combinedEnergy * 0.5})`;
  ctx.lineWidth = 2;
  ctx.stroke();

  ctx.restore();

  // 6. Optional Hand Raise Telemetry Indicator (only when real camera detects hand raised)
  const drawHandRing = (pos: { x: number; y: number } | null, label: string) => {
    if (!pos) return;
    const hx = pos.x * w;
    const hy = pos.y * h;
    ctx.save();
    ctx.strokeStyle = `rgba(${palette.primaryRgb}, 0.85)`;
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(hx, hy, 18 + Math.sin(opts.timeSec * 5) * 3, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = `rgba(${palette.primaryRgb}, 0.92)`;
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(label, hx, hy - 26);
    ctx.restore();
  };
  if (opts.motion.leftHandRaised) drawHandRing(opts.motion.leftHandPos, 'MÃO ESQ');
  if (opts.motion.rightHandRaised) drawHandRing(opts.motion.rightHandPos, 'MÃO DIR');

  // 7. Subtle Edge Vignette
  const vignette = ctx.createRadialGradient(
    w * 0.5,
    h * 0.48,
    minDim * 0.34,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.72
  );
  vignette.addColorStop(0, 'rgba(4, 7, 12, 0)');
  vignette.addColorStop(1, 'rgba(4, 7, 12, 0.65)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);
}
