import { useEffect, useRef } from 'react';

export interface UseVisibilityPollingOptions {
  /** Run immediately when enabled or deps change. Defaults to true. */
  immediate?: boolean;
  /** Run immediately when tab becomes visible again. Defaults to true. */
  runOnResume?: boolean;
  /** Toggle polling on/off. Defaults to true. */
  enabled?: boolean;
}

/**
 * Executes a periodic callback only while the browser tab is visible,
 * avoiding redundant background network calls and battery/tunnel overhead.
 */
export function useVisibilityPolling(
  callback: () => unknown,
  intervalMs: number,
  options: UseVisibilityPollingOptions = {}
): void {
  const { immediate = true, runOnResume = true, enabled = true } = options;
  const savedCallback = useRef(callback);

  useEffect(() => {
    savedCallback.current = callback;
  }, [callback]);

  useEffect(() => {
    if (!enabled || intervalMs <= 0) return;

    let timer: number | undefined;
    let stopped = false;

    const isVisible = () =>
      typeof document === 'undefined' || document.visibilityState === 'visible';

    const clearTimer = () => {
      if (timer !== undefined) {
        window.clearInterval(timer);
        timer = undefined;
      }
    };

    const tick = () => {
      if (stopped || !isVisible()) return;
      void savedCallback.current();
    };

    const startTimer = () => {
      clearTimer();
      if (!isVisible()) return;
      timer = window.setInterval(tick, intervalMs);
    };

    const onVisibilityChange = () => {
      if (stopped) return;
      if (isVisible()) {
        if (runOnResume) tick();
        startTimer();
      } else {
        clearTimer();
      }
    };

    if (immediate && isVisible()) {
      void savedCallback.current();
    }
    startTimer();
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      stopped = true;
      clearTimer();
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [enabled, intervalMs, immediate, runOnResume]);
}
