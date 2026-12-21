import { useIsFocused } from '@react-navigation/native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

// Check every 3-5 seconds initially. Callers can opt into slower checks after
// a minute, while keeping manual refresh available.
export const SCI_POLL_DELAYS_MS = [3000, 4000, 5000];
export const SCI_POLL_MAX_MS = 60 * 1000;

type Options = {
  enabled: boolean;
  delaysMs?: number[];
  maxMs?: number;
  slowDelayMs?: number;
  settledDelayMs?: number;
};

// Runs `task` now and then again after each delay while the screen is in
// front and the app is in the foreground. The task returns true when there is
// nothing more to wait for. After maxMs, `timedOut` is true and checks either
// stop or continue at slowDelayMs;
// `refresh` starts a fresh round. Going to the background pauses it.
export function useBackoffPoll(task: () => Promise<boolean | void>, { enabled, delaysMs = SCI_POLL_DELAYS_MS, maxMs = SCI_POLL_MAX_MS, slowDelayMs, settledDelayMs }: Options) {
  const focused = useIsFocused();
  const [foreground, setForeground] = useState(AppState.currentState === 'active');
  const [round, setRound] = useState(0);
  const [timedOut, setTimedOut] = useState(false);
  const taskRef = useRef(task);
  useEffect(() => {
    taskRef.current = task;
  }, [task]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => setForeground(state === 'active'));
    return () => sub.remove();
  }, []);

  useEffect(() => {
    if (!enabled || !focused || !foreground) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let startedAt = Date.now();
    let step = 0;
    setTimedOut(false);
    const tick = async () => {
      let done = false;
      try {
        done = (await taskRef.current()) === true;
      } catch {
        // A failed look is just tried again on the next turn.
      }
      if (cancelled) return;
      if (done) {
        setTimedOut(false);
        startedAt = Date.now();
        step = 0;
        if (settledDelayMs) timer = setTimeout(tick, settledDelayMs);
        return;
      }
      if (Date.now() - startedAt >= maxMs) {
        setTimedOut(true);
        if (slowDelayMs) timer = setTimeout(tick, slowDelayMs);
        return;
      }
      timer = setTimeout(tick, delaysMs[Math.min(step++, delaysMs.length - 1)]);
    };
    tick();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [enabled, focused, foreground, round, delaysMs, maxMs, slowDelayMs, settledDelayMs]);

  const refresh = useCallback(() => setRound((r) => r + 1), []);
  return { timedOut, refresh };
}
