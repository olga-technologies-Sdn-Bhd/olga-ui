import { useFocusEffect } from '@react-navigation/native';
import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';

// Runs `task` on focus and then every `intervalMs` while the screen is focused
// and the app is in the foreground. Realtime can trigger a separate catch-up.
// Coming back to the foreground runs it once straight away. Overlapping runs
// are skipped.
export function usePollWhileFocused(task: () => Promise<void> | void, intervalMs: number) {
  const taskRef = useRef(task);
  const running = useRef<Promise<void> | null>(null);
  useEffect(() => {
    taskRef.current = task;
  }, [task]);

  useFocusEffect(
    useCallback(() => {
      let timer: ReturnType<typeof setInterval> | null = null;
      const run = () => {
        if (running.current) return;
        const request = Promise.resolve().then(() => taskRef.current()).catch(() => {
          if (__DEV__) console.warn('Focused refresh failed');
        });
        running.current = request;
        void request.then(() => { running.current = null; });
      };
      const start = () => {
        if (timer) return;
        timer = setInterval(run, intervalMs);
        // A poll cancelled on blur may still be settling when focus returns.
        const active = running.current;
        if (active) void active.then(() => { if (timer) run(); });
        else run();
      };
      const stop = () => {
        if (timer) clearInterval(timer);
        timer = null;
      };
      if (AppState.currentState === 'active') start();
      const sub = AppState.addEventListener('change', (state) => (state === 'active' ? start() : stop()));
      return () => {
        stop();
        sub.remove();
      };
    }, [intervalMs])
  );
}
