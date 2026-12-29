const BENIGN_MEDIAPIPE_PATTERNS: RegExp[] = [
  /^INFO:\s*Created TensorFlow Lite XNNPACK delegate/i,
  /^INFO:\s/i,
  /^WARNING:\s*All log messages before absl::InitializeLog\(\)/i,
  /Feedback manager requires a model with a single signature/i,
  /^GL version:\s/i,
  /^OpenGL error checking is disabled/i,
  /^Graph successfully started running/i,
  /^[IW]\d{4}\s+\d{2}:\d{2}:\d{2}\.\d+\s+\d+\s/,
];

function isBenignMediaPipeLog(args: unknown[]): boolean {
  if (args.length === 0) return false;
  const text = args
    .map((part) => (typeof part === 'string' ? part : String(part ?? '')))
    .join(' ')
    .trim();
  if (!text) return false;
  return BENIGN_MEDIAPIPE_PATTERNS.some((pattern) => pattern.test(text));
}

const FILTER_FLAG = '__a30MediaPipeLogFilterInstalled';

export function installMediaPipeLogFilter(): void {
  if (typeof window === 'undefined' || typeof console === 'undefined') return;
  const g = globalThis as Record<string, unknown>;
  if (g[FILTER_FLAG]) return;
  g[FILTER_FLAG] = true;

  const originalError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    if (isBenignMediaPipeLog(args)) {
      console.debug(...args);
      return;
    }
    originalError(...args);
  };
}
