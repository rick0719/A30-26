import type { AvatarMirrorMode, MotionMirrorState } from '../types/a30';

export interface AvatarFacialAnchors {
  leftEyeU: number;
  leftEyeV: number;
  rightEyeU: number;
  rightEyeV: number;
  eyeHalfW: number;
  browV: number;
  noseU: number;
  noseV: number;
  mouthU: number;
  mouthV: number;
  mouthHalfW: number;
  chinV: number;
}

export const DEFAULT_AVATAR_ANCHORS: AvatarFacialAnchors = {
  leftEyeU: 0.41,
  leftEyeV: 0.365,
  rightEyeU: 0.59,
  rightEyeV: 0.365,
  eyeHalfW: 0.036,
  browV: 0.318,
  noseU: 0.5,
  noseV: 0.46,
  mouthU: 0.5,
  mouthV: 0.555,
  mouthHalfW: 0.068,
  chinV: 0.68,
};

export interface AvatarRenderOptions {
  motion: MotionMirrorState;
  mirrorMode: AvatarMirrorMode;
  aiAudioLevel: number;
  isAiSpeaking: boolean;
  isConnected: boolean;
  timeSec: number;
  anchors?: AvatarFacialAnchors | null;
}

interface PortraitToneCache {
  eyelidColorL: string;
  eyelidShadowL: string;
  eyelidColorR: string;
  eyelidShadowR: string;
  lipShadowColor: string;
  lipHighlightColor: string;
}

const toneCache = new WeakMap<HTMLImageElement, PortraitToneCache>();

function clamp(v: number, min: number, max: number): number {
  return v < min ? min : v > max ? max : v;
}

function clampByte(n: number): number {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function smoothInfluence(dx: number, dy: number, radius: number): number {
  const distSq = dx * dx + dy * dy;
  const rSq = radius * radius;
  if (distSq >= rSq) return 0;
  const t = 1 - distSq / rSq;
  return t * t;
}

function samplePortraitTones(
  img: HTMLImageElement,
  anchors: AvatarFacialAnchors
): PortraitToneCache {
  const cached = toneCache.get(img);
  if (cached) return cached;

  const fallback: PortraitToneCache = {
    eyelidColorL: 'rgb(168, 128, 108)',
    eyelidShadowL: 'rgb(108, 78, 66)',
    eyelidColorR: 'rgb(168, 128, 108)',
    eyelidShadowR: 'rgb(108, 78, 66)',
    lipShadowColor: 'rgb(122, 62, 62)',
    lipHighlightColor: 'rgb(178, 106, 102)',
  };

  if (typeof document === 'undefined' || img.naturalWidth === 0) return fallback;

  try {
    const c = document.createElement('canvas');
    const sw = 128;
    const sh = 128;
    c.width = sw;
    c.height = sh;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    if (!ctx) return fallback;
    ctx.drawImage(img, 0, 0, sw, sh);

    const sampleAvg = (u: number, v: number, radiusPx = 2): [number, number, number] => {
      const cx = Math.max(radiusPx, Math.min(sw - 1 - radiusPx, Math.round(u * sw)));
      const cy = Math.max(radiusPx, Math.min(sh - 1 - radiusPx, Math.round(v * sh)));
      const data = ctx.getImageData(
        cx - radiusPx,
        cy - radiusPx,
        radiusPx * 2 + 1,
        radiusPx * 2 + 1
      ).data;
      let r = 0;
      let g = 0;
      let b = 0;
      const count = data.length / 4;
      for (let i = 0; i < data.length; i += 4) {
        r += data[i];
        g += data[i + 1];
        b += data[i + 2];
      }
      return [r / count, g / count, b / count];
    };

    const [lr, lg, lb] = sampleAvg(anchors.leftEyeU, Math.max(0.08, anchors.leftEyeV - 0.028), 2);
    const [rr, rg, rb] = sampleAvg(anchors.rightEyeU, Math.max(0.08, anchors.rightEyeV - 0.028), 2);
    const [pr, pg, pb] = sampleAvg(anchors.mouthU, Math.min(0.95, anchors.mouthV + 0.016), 2);

    const result: PortraitToneCache = {
      eyelidColorL: `rgb(${clampByte(lr)}, ${clampByte(lg)}, ${clampByte(lb)})`,
      eyelidShadowL: `rgb(${clampByte(lr * 0.62)}, ${clampByte(lg * 0.6)}, ${clampByte(lb * 0.6)})`,
      eyelidColorR: `rgb(${clampByte(rr)}, ${clampByte(rg)}, ${clampByte(rb)})`,
      eyelidShadowR: `rgb(${clampByte(rr * 0.62)}, ${clampByte(rg * 0.6)}, ${clampByte(rb * 0.6)})`,
      lipShadowColor: `rgb(${clampByte(pr * 0.72)}, ${clampByte(pg * 0.6)}, ${clampByte(pb * 0.6)})`,
      lipHighlightColor: `rgb(${clampByte(pr * 1.06)}, ${clampByte(pg * 0.96)}, ${clampByte(pb * 0.96)})`,
    };
    toneCache.set(img, result);
    return result;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Hardware-Accelerated WebGL 48x48 Anatomical 3D Mesh + Studio Lighting
// ---------------------------------------------------------------------------
const GL_GRID = 48;

const VERT_SRC = `
attribute vec2 a_uv;
uniform vec2 u_canvasSize;
uniform vec2 u_origin;
uniform vec2 u_drawSize;
uniform vec4 u_pose;      // yaw, pitch, roll, scale
uniform vec2 u_offset;    // offX, offY
uniform vec4 u_eyes;      // leftEyeU, leftEyeV, rightEyeU, rightEyeV
uniform vec4 u_mouth;     // mouthU, mouthV, mouthHalfW, browV
uniform vec2 u_nose;      // noseU, noseV
uniform vec4 u_expr;      // blinkL, blinkR, jaw, smile
uniform vec4 u_expr2;     // brow, gazeX, gazeY, pucker

varying vec2 v_texUv;
varying float v_light;

float smoothInf(vec2 d, float r) {
  float d2 = dot(d, d);
  float r2 = r * r;
  if (d2 >= r2) return 0.0;
  float t = 1.0 - d2 / r2;
  return t * t;
}

void main() {
  float u = a_uv.x;
  float v = a_uv.y;
  float mob = v < 0.75 ? 1.0 : max(0.28, 1.0 - (v - 0.75) * 2.5);

  float eyeSpan = max(0.12, abs(u_eyes.z - u_eyes.x));
  float eyeR = eyeSpan * 0.42;

  float blinkL = u_expr.x;
  float blinkR = u_expr.y;
  float jaw = u_expr.z;
  float smile = u_expr.w;
  float brow = u_expr2.x;
  float pucker = u_expr2.w;

  // Texture sampling offset (pulls real eyelid skin down over iris smoothly when blinking)
  vec2 texUv = a_uv;
  if (blinkL > 0.02) {
    float wTexL = smoothInf(vec2(u - u_eyes.x, (v - u_eyes.y) * 1.85), eyeR * 0.72);
    texUv.y -= wTexL * blinkL * 0.032;
  }
  if (blinkR > 0.02) {
    float wTexR = smoothInf(vec2(u - u_eyes.z, (v - u_eyes.w) * 1.85), eyeR * 0.72);
    texUv.y -= wTexR * blinkR * 0.032;
  }

  // Vertex anatomical displacement
  float du = u;
  float dv = v;

  // Eyelid pinch
  if (blinkL > 0.02) {
    float wUpL = v <= u_eyes.y + 0.014 ? smoothInf(vec2(u - u_eyes.x, (v - (u_eyes.y - 0.018)) * 1.5), eyeR * 0.85) : 0.0;
    float wLoL = v > u_eyes.y - 0.004 ? smoothInf(vec2(u - u_eyes.x, (v - (u_eyes.y + 0.016)) * 1.8), eyeR * 0.72) : 0.0;
    dv += wUpL * blinkL * 0.022 - wLoL * blinkL * 0.008;
  }
  if (blinkR > 0.02) {
    float wUpR = v <= u_eyes.w + 0.014 ? smoothInf(vec2(u - u_eyes.z, (v - (u_eyes.w - 0.018)) * 1.5), eyeR * 0.85) : 0.0;
    float wLoR = v > u_eyes.w - 0.004 ? smoothInf(vec2(u - u_eyes.z, (v - (u_eyes.w + 0.016)) * 1.8), eyeR * 0.72) : 0.0;
    dv += wUpR * blinkR * 0.022 - wLoR * blinkR * 0.008;
  }

  // Eyebrows raise
  if (brow > 0.02) {
    float wBrL = smoothInf(vec2(u - u_eyes.x, (v - u_mouth.w) * 1.65), eyeR * 0.95);
    float wBrR = smoothInf(vec2(u - u_eyes.z, (v - u_mouth.w) * 1.65), eyeR * 0.95);
    dv -= (wBrL + wBrR) * brow * 0.024;
  }

  // Articulated jaw & lip split
  float mU = u_mouth.x;
  float mV = u_mouth.y;
  float mW = u_mouth.z;
  if (jaw > 0.015) {
    if (v < mV) {
      float wUpLip = smoothInf(vec2((u - mU) * 1.35, (v - (mV - 0.012)) * 2.4), mW * 1.35);
      dv -= wUpLip * jaw * 0.011;
    } else {
      float wLowJaw = smoothInf(vec2((u - mU) * 1.08, (v - (mV + 0.042)) * 0.85), mW * 2.15);
      dv += wLowJaw * jaw * 0.058;
    }
  }

  // Smile + cheek lift
  if (smile > 0.02) {
    float cL = mU - mW;
    float cR = mU + mW;
    float wSmL = smoothInf(vec2(u - cL, v - mV), 0.08);
    float wSmR = smoothInf(vec2(u - cR, v - mV), 0.08);
    du += (wSmR - wSmL) * smile * 0.016;
    dv -= (wSmL + wSmR) * smile * 0.015;
    // Subtle cheek lift under eyes
    float wCkL = smoothInf(vec2(u - u_eyes.x, (v - (u_eyes.y + 0.08)) * 1.3), 0.09);
    float wCkR = smoothInf(vec2(u - u_eyes.z, (v - (u_eyes.w + 0.08)) * 1.3), 0.09);
    dv -= (wCkL + wCkR) * smile * 0.008;
  }

  // Lip pucker/funnel for rounded speech vowels
  if (pucker > 0.02) {
    float cL = mU - mW * 0.9;
    float cR = mU + mW * 0.9;
    float wPkL = smoothInf(vec2(u - cL, v - mV), 0.065);
    float wPkR = smoothInf(vec2(u - cR, v - mV), 0.065);
    du += (wPkL - wPkR) * pucker * 0.013;
  }

  // True 3D facial depth & perspective head rotation around neck pivot
  float yaw = u_pose.x;
  float pitch = u_pose.y;
  float roll = u_pose.z;

  float faceDome = smoothInf(vec2((u - u_nose.x) * 1.05, (v - u_nose.y) * 0.88), 0.38);
  float zDepth = faceDome * 0.22 * mob;

  vec2 pivot = vec2(0.5, 0.72);
  vec3 rel = vec3(du - pivot.x, dv - pivot.y, zDepth);

  // Rotate Y (yaw) and X (pitch) weighted by headMobility
  float yAngle = yaw * 0.55 * mob;
  float pAngle = pitch * 0.48 * mob;
  float cy = cos(yAngle);
  float sy = sin(yAngle);
  float rx1 = rel.x * cy + rel.z * sy;
  float rz1 = -rel.x * sy + rel.z * cy;

  float cp = cos(pAngle);
  float sp = sin(pAngle);
  float ry2 = rel.y * cp - rz1 * sp;
  float rz2 = rel.y * sp + rz1 * cp;

  // Subtle nose-center parallax + perspective foreshortening
  float persp = 1.0 / (1.0 - clamp(rz2 * 0.42, -0.2, 0.25));
  float px = rx1 * persp + yaw * 0.032 * faceDome * mob;
  float py = ry2 * persp + pitch * 0.028 * faceDome * mob;

  // Roll around Z
  float cr = cos(roll);
  float sr = sin(roll);
  float rotX = px * cr - py * sr;
  float rotY = px * sr + py * cr;

  float finalU = pivot.x + mix(px, rotX, mob) + u_offset.x * mob;
  float finalV = pivot.y + mix(py, rotY, mob) + u_offset.y * mob;

  vec2 pixelPos = u_origin + vec2(finalU, finalV) * u_drawSize;
  vec2 ndc = vec2(
    (pixelPos.x / u_canvasSize.x) * 2.0 - 1.0,
    1.0 - (pixelPos.y / u_canvasSize.y) * 2.0
  );

  gl_Position = vec4(ndc, 0.0, 1.0);
  v_texUv = texUv;

  // Dynamic studio key-light modulation when turning head
  float sideNorm = (u - u_nose.x) * 2.2;
  v_light = 1.0 + clamp((sideNorm * yaw * 0.14 - (v - u_nose.y) * pitch * 0.08) * faceDome, -0.09, 0.09);
}
`;

const FRAG_SRC = `
precision mediump float;
uniform sampler2D u_texCurr;
uniform sampler2D u_texPrev;
uniform float u_crossfade;
varying vec2 v_texUv;
varying float v_light;

void main() {
  vec2 uv = clamp(v_texUv, 0.0, 1.0);
  vec4 cCurr = texture2D(u_texCurr, uv);
  vec4 cPrev = texture2D(u_texPrev, uv);
  vec4 color = mix(cPrev, cCurr, u_crossfade);
  gl_FragColor = vec4(clamp(color.rgb * v_light, 0.0, 1.0), color.a);
}
`;

interface WebGLAvatarPipeline {
  canvas: HTMLCanvasElement;
  gl: WebGLRenderingContext;
  program: WebGLProgram;
  indexCount: number;
  texCurr: WebGLTexture;
  texPrev: WebGLTexture;
  currImg: HTMLImageElement | null;
  prevImg: HTMLImageElement | null;
  transitionStartSec: number;
  loc: {
    a_uv: number;
    u_canvasSize: WebGLUniformLocation | null;
    u_origin: WebGLUniformLocation | null;
    u_drawSize: WebGLUniformLocation | null;
    u_pose: WebGLUniformLocation | null;
    u_offset: WebGLUniformLocation | null;
    u_eyes: WebGLUniformLocation | null;
    u_mouth: WebGLUniformLocation | null;
    u_nose: WebGLUniformLocation | null;
    u_expr: WebGLUniformLocation | null;
    u_expr2: WebGLUniformLocation | null;
    u_texCurr: WebGLUniformLocation | null;
    u_texPrev: WebGLUniformLocation | null;
    u_crossfade: WebGLUniformLocation | null;
  };
}

const glPipelineMap = new WeakMap<HTMLCanvasElement, WebGLAvatarPipeline | null>();

function compileShader(gl: WebGLRenderingContext, type: number, src: string): WebGLShader | null {
  const sh = gl.createShader(type);
  if (!sh) return null;
  gl.shaderSource(sh, src);
  gl.compileShader(sh);
  if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
    gl.deleteShader(sh);
    return null;
  }
  return sh;
}

function getOrCreateWebGLPipeline(
  destCanvas: HTMLCanvasElement
): WebGLAvatarPipeline | null {
  if (glPipelineMap.has(destCanvas)) {
    return glPipelineMap.get(destCanvas) ?? null;
  }
  try {
    const glCanvas = document.createElement('canvas');
    glCanvas.width = destCanvas.width || 960;
    glCanvas.height = destCanvas.height || 720;
    const gl = glCanvas.getContext('webgl', {
      alpha: false,
      antialias: true,
      premultipliedAlpha: false,
      preserveDrawingBuffer: true,
    });
    if (!gl) {
      glPipelineMap.set(destCanvas, null);
      return null;
    }

    const vs = compileShader(gl, gl.VERTEX_SHADER, VERT_SRC);
    const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) {
      glPipelineMap.set(destCanvas, null);
      return null;
    }

    const program = gl.createProgram();
    if (!program) {
      glPipelineMap.set(destCanvas, null);
      return null;
    }
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      glPipelineMap.set(destCanvas, null);
      return null;
    }

    // Build 48x48 vertex + index grid
    const verts: number[] = [];
    for (let gy = 0; gy <= GL_GRID; gy++) {
      for (let gx = 0; gx <= GL_GRID; gx++) {
        verts.push(gx / GL_GRID, gy / GL_GRID);
      }
    }
    const indices: number[] = [];
    for (let gy = 0; gy < GL_GRID; gy++) {
      for (let gx = 0; gx < GL_GRID; gx++) {
        const i00 = gy * (GL_GRID + 1) + gx;
        const i10 = i00 + 1;
        const i01 = i00 + (GL_GRID + 1);
        const i11 = i01 + 1;
        indices.push(i00, i10, i11, i00, i11, i01);
      }
    }

    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array(verts), gl.STATIC_DRAW);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(indices), gl.STATIC_DRAW);

    const createTex = (): WebGLTexture => {
      const tex = gl.createTexture()!;
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      return tex;
    };

    const texCurr = createTex();
    const texPrev = createTex();

    const pipeline: WebGLAvatarPipeline = {
      canvas: glCanvas,
      gl,
      program,
      indexCount: indices.length,
      texCurr,
      texPrev,
      currImg: null,
      prevImg: null,
      transitionStartSec: 0,
      loc: {
        a_uv: gl.getAttribLocation(program, 'a_uv'),
        u_canvasSize: gl.getUniformLocation(program, 'u_canvasSize'),
        u_origin: gl.getUniformLocation(program, 'u_origin'),
        u_drawSize: gl.getUniformLocation(program, 'u_drawSize'),
        u_pose: gl.getUniformLocation(program, 'u_pose'),
        u_offset: gl.getUniformLocation(program, 'u_offset'),
        u_eyes: gl.getUniformLocation(program, 'u_eyes'),
        u_mouth: gl.getUniformLocation(program, 'u_mouth'),
        u_nose: gl.getUniformLocation(program, 'u_nose'),
        u_expr: gl.getUniformLocation(program, 'u_expr'),
        u_expr2: gl.getUniformLocation(program, 'u_expr2'),
        u_texCurr: gl.getUniformLocation(program, 'u_texCurr'),
        u_texPrev: gl.getUniformLocation(program, 'u_texPrev'),
        u_crossfade: gl.getUniformLocation(program, 'u_crossfade'),
      },
    };
    glPipelineMap.set(destCanvas, pipeline);
    return pipeline;
  } catch {
    glPipelineMap.set(destCanvas, null);
    return null;
  }
}

function uploadTexture(gl: WebGLRenderingContext, tex: WebGLTexture, img: HTMLImageElement) {
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, 0);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, img);
}

// ---------------------------------------------------------------------------
// 2D Triangle Fallback (used only if WebGL is unavailable)
// ---------------------------------------------------------------------------
const FALLBACK_GRID = 24;

function drawTexturedTriangle2D(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  sx0: number,
  sy0: number,
  sx1: number,
  sy1: number,
  sx2: number,
  sy2: number,
  dx0: number,
  dy0: number,
  dx1: number,
  dy1: number,
  dx2: number,
  dy2: number
) {
  const cx = (dx0 + dx1 + dx2) / 3;
  const cy = (dy0 + dy1 + dy2) / 3;
  const pad = 0.65;
  const expand = (px: number, py: number): [number, number] => {
    const vx = px - cx;
    const vy = py - cy;
    const len = Math.hypot(vx, vy) || 1;
    return [px + (vx / len) * pad, py + (vy / len) * pad];
  };
  const [ex0, ey0] = expand(dx0, dy0);
  const [ex1, ey1] = expand(dx1, dy1);
  const [ex2, ey2] = expand(dx2, dy2);

  const denom = sx0 * (sy1 - sy2) + sx1 * (sy2 - sy0) + sx2 * (sy0 - sy1);
  if (Math.abs(denom) < 1e-4) return;

  const m11 = (dx0 * (sy1 - sy2) + dx1 * (sy2 - sy0) + dx2 * (sy0 - sy1)) / denom;
  const m12 = (dy0 * (sy1 - sy2) + dy1 * (sy2 - sy0) + dy2 * (sy0 - sy1)) / denom;
  const m21 = (dx0 * (sx2 - sx1) + dx1 * (sx0 - sx2) + dx2 * (sx1 - sx0)) / denom;
  const m22 = (dy0 * (sx2 - sx1) + dy1 * (sx0 - sx2) + dy2 * (sx1 - sx0)) / denom;
  const tx =
    (dx0 * (sx1 * sy2 - sx2 * sy1) +
      dx1 * (sx2 * sy0 - sx0 * sy2) +
      dx2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;
  const ty =
    (dy0 * (sx1 * sy2 - sx2 * sy1) +
      dy1 * (sx2 * sy0 - sx0 * sy2) +
      dy2 * (sx0 * sy1 - sx1 * sy0)) /
    denom;

  ctx.save();
  ctx.beginPath();
  ctx.moveTo(ex0, ey0);
  ctx.lineTo(ex1, ey1);
  ctx.lineTo(ex2, ey2);
  ctx.closePath();
  ctx.clip();
  ctx.transform(m11, m12, m21, m22, tx, ty);
  ctx.drawImage(img, 0, 0);
  ctx.restore();
}

export function renderMirroredAvatarCanvas(
  canvas: HTMLCanvasElement,
  img: HTMLImageElement,
  opts: AvatarRenderOptions
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx || !img.complete || img.naturalWidth === 0) return;

  const w = canvas.width;
  const h = canvas.height;

  const anchors = opts.anchors || DEFAULT_AVATAR_ANCHORS;
  const tones = samplePortraitTones(img, anchors);
  const { motion, mirrorMode, aiAudioLevel, isAiSpeaking, timeSec } = opts;

  const breathY = Math.sin(timeSec * 1.8) * 0.004;
  const idleMicroYaw = motion.detected ? 0 : Math.sin(timeSec * 0.9) * 0.024;

  const cyclePos = (timeSec * 0.27) % 1;
  const autoIdleBlink =
    cyclePos > 0.94 ? Math.sin(((cyclePos - 0.94) / 0.06) * Math.PI) : 0;

  const yaw = motion.yaw + idleMicroYaw;
  const pitch = motion.pitch;
  const roll = motion.roll;
  const offX = motion.offsetX * 0.14;
  const offY = motion.offsetY * 0.12 + breathY;
  const scale = motion.scale;

  const jawUser = mirrorMode === 'mirror_all' ? motion.jawOpen : 0;
  const aiTalk = isAiSpeaking
    ? Math.min(1, aiAudioLevel * 2.4 + Math.abs(Math.sin(timeSec * 15)) * aiAudioLevel * 0.45)
    : 0;
  const jaw = Math.min(1, Math.max(jawUser, aiTalk));
  const smile = mirrorMode === 'mirror_all' ? motion.smile : aiTalk * 0.25;
  const brow = mirrorMode === 'mirror_all' ? motion.browRaise : aiTalk * 0.18;
  const pucker = mirrorMode === 'mirror_all' ? motion.mouthPucker ?? 0 : 0;
  const gazeX = mirrorMode === 'mirror_all' ? motion.gazeX ?? 0 : 0;
  const gazeY = mirrorMode === 'mirror_all' ? motion.gazeY ?? 0 : 0;

  const useCameraBlink =
    mirrorMode === 'mirror_all' && motion.detected && motion.engine === 'mediapipe';
  const blinkL = useCameraBlink ? motion.blinkLeft : Math.max(motion.blinkLeft, autoIdleBlink);
  const blinkR = useCameraBlink ? motion.blinkRight : Math.max(motion.blinkRight, autoIdleBlink);

  const imgW = img.naturalWidth;
  const imgH = img.naturalHeight;
  const canvasAspect = w / h;
  const imgAspect = imgW / imgH;

  let drawW = w;
  let drawH = h;
  if (imgAspect > canvasAspect) {
    drawH = h;
    drawW = h * imgAspect;
  } else {
    drawW = w;
    drawH = w / imgAspect;
  }

  const baseScale = 1.07 * scale;
  drawW *= baseScale;
  drawH *= baseScale;

  const originX = (w - drawW) * 0.5;
  const originY = (h - drawH) * 0.5;

  // 1. Try GPU WebGL 48x48 3D mesh render first
  const glPipe = getOrCreateWebGLPipeline(canvas);
  if (glPipe) {
    const { gl } = glPipe;
    if (glPipe.canvas.width !== w || glPipe.canvas.height !== h) {
      glPipe.canvas.width = w;
      glPipe.canvas.height = h;
    }

    if (glPipe.currImg !== img) {
      if (glPipe.currImg && glPipe.currImg.complete && glPipe.currImg.naturalWidth > 0) {
        glPipe.prevImg = glPipe.currImg;
        uploadTexture(gl, glPipe.texPrev, glPipe.prevImg);
        glPipe.transitionStartSec = timeSec;
      } else {
        glPipe.prevImg = img;
        uploadTexture(gl, glPipe.texPrev, img);
        glPipe.transitionStartSec = timeSec - 1;
      }
      glPipe.currImg = img;
      uploadTexture(gl, glPipe.texCurr, img);
    }

    const crossfade = clamp((timeSec - glPipe.transitionStartSec) / 0.32, 0, 1);

    gl.viewport(0, 0, w, h);
    gl.clearColor(0.02, 0.031, 0.051, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(glPipe.program);

    gl.enableVertexAttribArray(glPipe.loc.a_uv);
    gl.vertexAttribPointer(glPipe.loc.a_uv, 2, gl.FLOAT, false, 0, 0);

    gl.uniform2f(glPipe.loc.u_canvasSize, w, h);
    gl.uniform2f(glPipe.loc.u_origin, originX, originY);
    gl.uniform2f(glPipe.loc.u_drawSize, drawW, drawH);
    gl.uniform4f(glPipe.loc.u_pose, yaw, pitch, roll, scale);
    gl.uniform2f(glPipe.loc.u_offset, offX, offY);
    gl.uniform4f(
      glPipe.loc.u_eyes,
      anchors.leftEyeU,
      anchors.leftEyeV,
      anchors.rightEyeU,
      anchors.rightEyeV
    );
    gl.uniform4f(
      glPipe.loc.u_mouth,
      anchors.mouthU,
      anchors.mouthV,
      anchors.mouthHalfW,
      anchors.browV
    );
    gl.uniform2f(glPipe.loc.u_nose, anchors.noseU, anchors.noseV);
    gl.uniform4f(glPipe.loc.u_expr, blinkL, blinkR, jaw, smile);
    gl.uniform4f(glPipe.loc.u_expr2, brow, gazeX, gazeY, pucker);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, glPipe.texCurr);
    gl.uniform1i(glPipe.loc.u_texCurr, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, glPipe.texPrev);
    gl.uniform1i(glPipe.loc.u_texPrev, 1);

    gl.uniform1f(glPipe.loc.u_crossfade, crossfade);

    gl.drawElements(gl.TRIANGLES, glPipe.indexCount, gl.UNSIGNED_SHORT, 0);

    ctx.drawImage(glPipe.canvas, 0, 0);
  } else {
    // 2D Fallback mesh
    ctx.fillStyle = '#05080D';
    ctx.fillRect(0, 0, w, h);

    const pivotU = 0.5;
    const pivotV = 0.72;
    const cosR = Math.cos(roll);
    const sinR = Math.sin(roll);
    const eyeSpanU = Math.max(0.12, Math.abs(anchors.rightEyeU - anchors.leftEyeU));
    const eyeRadius = eyeSpanU * 0.42;

    const vertsX = new Float32Array((FALLBACK_GRID + 1) * (FALLBACK_GRID + 1));
    const vertsY = new Float32Array((FALLBACK_GRID + 1) * (FALLBACK_GRID + 1));
    const srcU = new Float32Array((FALLBACK_GRID + 1) * (FALLBACK_GRID + 1));
    const srcV = new Float32Array((FALLBACK_GRID + 1) * (FALLBACK_GRID + 1));

    for (let gy = 0; gy <= FALLBACK_GRID; gy++) {
      const v = gy / FALLBACK_GRID;
      const headMobility = v < 0.75 ? 1.0 : Math.max(0.35, 1.0 - (v - 0.75) * 2.4);
      for (let gx = 0; gx <= FALLBACK_GRID; gx++) {
        const u = gx / FALLBACK_GRID;
        const idx = gy * (FALLBACK_GRID + 1) + gx;
        srcU[idx] = u * imgW;
        srcV[idx] = v * imgH;
        let du = u;
        let dv = v;
        if (blinkL > 0.04) {
          dv +=
            smoothInfluence(u - anchors.leftEyeU, (v - (anchors.leftEyeV - 0.018)) * 1.5, eyeRadius) *
            blinkL *
            0.022;
        }
        if (blinkR > 0.04) {
          dv +=
            smoothInfluence(u - anchors.rightEyeU, (v - (anchors.rightEyeV - 0.018)) * 1.5, eyeRadius) *
            blinkR *
            0.022;
        }
        if (jaw > 0.02 && v >= anchors.mouthV) {
          dv +=
            smoothInfluence(
              (u - anchors.mouthU) * 1.1,
              (v - (anchors.mouthV + 0.04)) * 0.85,
              anchors.mouthHalfW * 2.1
            ) *
            jaw *
            0.058;
        }
        const fcw = smoothInfluence((u - 0.5) * 0.95, (v - 0.45) * 0.85, 0.42);
        du += yaw * 0.07 * fcw * headMobility;
        dv += pitch * 0.06 * fcw * headMobility;
        const rx = du - pivotU;
        const ry = dv - pivotV;
        const rotX = rx * cosR - ry * sinR;
        const rotY = rx * sinR + ry * cosR;
        const fu = pivotU + rx * (1 - headMobility) + rotX * headMobility + offX * headMobility;
        const fv = pivotV + ry * (1 - headMobility) + rotY * headMobility + offY * headMobility;
        vertsX[idx] = originX + fu * drawW;
        vertsY[idx] = originY + fv * drawH;
      }
    }
    for (let gy = 0; gy < FALLBACK_GRID; gy++) {
      for (let gx = 0; gx < FALLBACK_GRID; gx++) {
        const i00 = gy * (FALLBACK_GRID + 1) + gx;
        const i10 = i00 + 1;
        const i01 = i00 + (FALLBACK_GRID + 1);
        const i11 = i01 + 1;
        drawTexturedTriangle2D(
          ctx,
          img,
          srcU[i00],
          srcV[i00],
          srcU[i10],
          srcV[i10],
          srcU[i11],
          srcV[i11],
          vertsX[i00],
          vertsY[i00],
          vertsX[i10],
          vertsY[i10],
          vertsX[i11],
          vertsY[i11]
        );
        drawTexturedTriangle2D(
          ctx,
          img,
          srcU[i00],
          srcV[i00],
          srcU[i11],
          srcV[i11],
          srcU[i01],
          srcV[i01],
          vertsX[i00],
          vertsY[i00],
          vertsX[i11],
          vertsY[i11],
          vertsX[i01],
          vertsY[i01]
        );
      }
    }
  }

  // Exact matching projection helper for overlay features (oral cavity, eyelid fold, catchlights)
  const pivotU = 0.5;
  const pivotV = 0.72;
  const cosR = Math.cos(roll);
  const sinR = Math.sin(roll);
  const eyeSpanU = Math.max(0.12, Math.abs(anchors.rightEyeU - anchors.leftEyeU));

  const mapPoint = (u: number, v: number): [number, number] => {
    const mob = v < 0.75 ? 1.0 : Math.max(0.28, 1.0 - (v - 0.75) * 2.5);
    const faceDome = smoothInfluence((u - anchors.noseU) * 1.05, (v - anchors.noseV) * 0.88, 0.38);
    const zDepth = faceDome * 0.22 * mob;
    const rx0 = u - pivotU;
    const ry0 = v - pivotV;

    const yAngle = yaw * 0.55 * mob;
    const pAngle = pitch * 0.48 * mob;
    const cy = Math.cos(yAngle);
    const sy = Math.sin(yAngle);
    const rx1 = rx0 * cy + zDepth * sy;
    const rz1 = -rx0 * sy + zDepth * cy;

    const cp = Math.cos(pAngle);
    const sp = Math.sin(pAngle);
    const ry2 = ry0 * cp - rz1 * sp;
    const rz2 = ry0 * sp + rz1 * cp;

    const persp = 1.0 / (1.0 - clamp(rz2 * 0.42, -0.2, 0.25));
    const px = rx1 * persp + yaw * 0.032 * faceDome * mob;
    const py = ry2 * persp + pitch * 0.028 * faceDome * mob;

    const rotX = px * cosR - py * sinR;
    const rotY = px * sinR + py * cosR;
    const fu = pivotU + px * (1 - mob) + rotX * mob + offX * mob;
    const fv = pivotV + py * (1 - mob) + rotY * mob + offY * mob;
    return [originX + fu * drawW, originY + fv * drawH];
  };

  // 2. Photorealistic 3D Shaded Oral Cavity + Recessed Ivory Teeth Arch when Mouth Opens
  if (jaw > 0.035) {
    const openV = anchors.mouthV + jaw * 0.015;
    const [mx, my] = mapPoint(anchors.mouthU, openV);
    const halfW =
      drawW *
      (anchors.mouthHalfW * (0.76 + smile * 0.14 - pucker * 0.22) * (1 - Math.abs(yaw) * 0.14));
    const halfH = drawH * (0.002 + jaw * 0.024);

    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(roll);

    // Soft outer lip-contour shading (prevents harsh pasted cutout look)
    const rimGrad = ctx.createRadialGradient(0, 0, halfH * 0.35, 0, 0, Math.max(halfW, halfH) * 1.18);
    rimGrad.addColorStop(0, tones.lipShadowColor);
    rimGrad.addColorStop(0.75, tones.lipShadowColor);
    rimGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.globalAlpha = Math.min(0.68, 0.18 + jaw * 0.58);
    ctx.fillStyle = rimGrad;
    ctx.beginPath();
    ctx.ellipse(0, halfH * 0.1, halfW * 1.12, halfH * 1.38, 0, 0, Math.PI * 2);
    ctx.fill();

    // Inner oral aperture path (realistic Cupid's bow arch + rounded lower lip curve)
    ctx.globalAlpha = Math.min(0.96, 0.32 + jaw * 0.85);
    ctx.beginPath();
    ctx.moveTo(-halfW, 0);
    ctx.quadraticCurveTo(0, -halfH * 0.72, halfW, 0);
    ctx.quadraticCurveTo(0, halfH * 1.32, -halfW, 0);
    ctx.closePath();

    const cavGrad = ctx.createLinearGradient(0, -halfH, 0, halfH * 1.3);
    cavGrad.addColorStop(0, '#0C0305');
    cavGrad.addColorStop(0.45, '#19060B');
    cavGrad.addColorStop(0.85, '#331018');
    cavGrad.addColorStop(1, '#260B11');
    ctx.fillStyle = cavGrad;
    ctx.fill();

    // Recessed warm-ivory upper teeth arch with soft upper-lip cast shadow & corner vignette
    if (jaw > 0.16) {
      ctx.save();
      ctx.clip();
      const teethAlpha = Math.min(0.82, (jaw - 0.16) * 1.18);
      const teethH = halfH * 0.54;
      const teethGrad = ctx.createLinearGradient(-halfW * 0.75, 0, halfW * 0.75, 0);
      teethGrad.addColorStop(0, `rgba(110, 96, 92, ${teethAlpha * 0.55})`);
      teethGrad.addColorStop(0.22, `rgba(218, 212, 202, ${teethAlpha})`);
      teethGrad.addColorStop(0.5, `rgba(234, 229, 220, ${teethAlpha})`);
      teethGrad.addColorStop(0.78, `rgba(218, 212, 202, ${teethAlpha})`);
      teethGrad.addColorStop(1, `rgba(110, 96, 92, ${teethAlpha * 0.55})`);

      ctx.fillStyle = teethGrad;
      ctx.beginPath();
      ctx.moveTo(-halfW * 0.72, -halfH * 0.65);
      ctx.lineTo(halfW * 0.72, -halfH * 0.65);
      ctx.quadraticCurveTo(0, -halfH * 0.65 + teethH * 1.25, -halfW * 0.72, -halfH * 0.65);
      ctx.closePath();
      ctx.fill();

      // Upper lip shadow cast across top of teeth
      const lipShadow = ctx.createLinearGradient(0, -halfH * 0.78, 0, -halfH * 0.2);
      lipShadow.addColorStop(0, 'rgba(12, 4, 6, 0.85)');
      lipShadow.addColorStop(1, 'rgba(12, 4, 6, 0)');
      ctx.fillStyle = lipShadow;
      ctx.fillRect(-halfW, -halfH * 0.85, halfW * 2, halfH * 0.7);
      ctx.restore();
    }

    // Subtle lower-lip rim catchlight
    ctx.globalAlpha = Math.min(0.42, jaw * 0.45);
    ctx.strokeStyle = tones.lipHighlightColor;
    ctx.lineWidth = Math.max(1.2, halfH * 0.22);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-halfW * 0.58, halfH * 0.92);
    ctx.quadraticCurveTo(0, halfH * 1.48, halfW * 0.58, halfH * 0.92);
    ctx.stroke();

    ctx.restore();
  }

  // 3. Subtle Eye Specular Gaze Catchlight + Photorealistic Skin-Matched Eyelid Closure
  const drawEyeDetail = (
    eyeU: number,
    eyeV: number,
    blinkAmount: number,
    skinColor: string,
    shadowColor: string
  ) => {
    const [ex, ey] = mapPoint(eyeU, eyeV);
    const eyeW = drawW * Math.max(anchors.eyeHalfW * 1.12, eyeSpanU * 0.22);
    const eyeH = drawH * 0.019;

    // Subtle live iris catchlight that tracks user gaze when eyes are open
    if (blinkAmount < 0.45) {
      ctx.save();
      ctx.translate(ex + gazeX * eyeW * 0.16, ey + gazeY * eyeH * 0.25);
      ctx.globalAlpha = (1 - blinkAmount * 2.1) * 0.34;
      ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
      ctx.beginPath();
      ctx.arc(-eyeW * 0.08, -eyeH * 0.18, Math.max(1.4, eyeW * 0.065), 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (blinkAmount <= 0.06) return;

    const closeFrac = Math.min(1, blinkAmount * 1.08);
    const lidBottomY = -eyeH + closeFrac * eyeH * 1.88;

    ctx.save();
    ctx.translate(ex, ey);
    ctx.rotate(roll);

    ctx.beginPath();
    ctx.ellipse(0, 0, eyeW * 1.08, eyeH * 1.18, 0, 0, Math.PI * 2);
    ctx.clip();

    const lidGrad = ctx.createLinearGradient(0, -eyeH * 1.15, 0, lidBottomY);
    lidGrad.addColorStop(0, skinColor);
    lidGrad.addColorStop(0.78, skinColor);
    lidGrad.addColorStop(1, shadowColor);

    ctx.fillStyle = lidGrad;
    ctx.globalAlpha = Math.min(0.95, 0.28 + closeFrac * 0.72);
    ctx.fillRect(-eyeW * 1.25, -eyeH * 1.35, eyeW * 2.5, eyeH * 1.35 + lidBottomY);

    ctx.strokeStyle = `rgba(14, 10, 12, ${Math.min(0.88, 0.25 + closeFrac * 0.65)})`;
    ctx.lineWidth = Math.max(1.5, eyeW * 0.082);
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-eyeW * 0.92, lidBottomY * 0.72);
    ctx.quadraticCurveTo(0, lidBottomY + eyeH * 0.2 * (closeFrac - 0.3), eyeW * 0.92, lidBottomY * 0.72);
    ctx.stroke();

    ctx.restore();
  };

  drawEyeDetail(anchors.leftEyeU, anchors.leftEyeV, blinkL, tones.eyelidColorL, tones.eyelidShadowL);
  drawEyeDetail(anchors.rightEyeU, anchors.rightEyeV, blinkR, tones.eyelidColorR, tones.eyelidShadowR);

  // 4. Hand Gesture Indicators
  const drawHandIndicator = (pos: { x: number; y: number } | null, side: 'L' | 'R') => {
    if (!pos) return;
    const hx = pos.x * w;
    const hy = pos.y * h;
    ctx.save();
    const pulse = 18 + Math.sin(timeSec * 6) * 3;
    const ringGrad = ctx.createRadialGradient(hx, hy, 2, hx, hy, pulse * 1.8);
    ringGrad.addColorStop(0, 'rgba(52, 211, 153, 0.45)');
    ringGrad.addColorStop(0.6, 'rgba(52, 211, 153, 0.14)');
    ringGrad.addColorStop(1, 'rgba(52, 211, 153, 0)');
    ctx.fillStyle = ringGrad;
    ctx.beginPath();
    ctx.arc(hx, hy, pulse * 1.8, 0, Math.PI * 2);
    ctx.fill();

    ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.lineWidth = 1.75;
    ctx.beginPath();
    ctx.arc(hx, hy, pulse, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = '#A7F3D0';
    ctx.font = '600 10px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textAlign = 'center';
    ctx.fillText(side === 'L' ? 'MÃO ESQ' : 'MÃO DIR', hx, hy - pulse - 6);
    ctx.restore();
  };

  if (motion.leftHandRaised) drawHandIndicator(motion.leftHandPos, 'L');
  if (motion.rightHandRaised) drawHandIndicator(motion.rightHandPos, 'R');

  // 5. Studio Vignette & AI Audio Border
  const vignette = ctx.createRadialGradient(
    w * 0.5,
    h * 0.45,
    Math.min(w, h) * 0.34,
    w * 0.5,
    h * 0.5,
    Math.max(w, h) * 0.72
  );
  vignette.addColorStop(0, 'rgba(5, 8, 13, 0)');
  vignette.addColorStop(1, 'rgba(5, 8, 13, 0.68)');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, w, h);

  if (isAiSpeaking && aiAudioLevel > 0.02) {
    ctx.save();
    ctx.strokeStyle = `rgba(52, 211, 153, ${Math.min(0.65, 0.18 + aiAudioLevel * 1.2)})`;
    ctx.lineWidth = 3;
    ctx.strokeRect(1.5, 1.5, w - 3, h - 3);
    ctx.restore();
  }
}
