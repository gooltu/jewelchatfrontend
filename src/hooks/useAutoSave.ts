import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';

export type AutoSaveState = 'idle' | 'pending' | 'saving' | 'saved' | 'error';

interface UseAutoSaveOptions {
  /** The current, already-normalized (e.g. trimmed) value of the field. */
  value: string;
  /** What the server already holds. A change to it (e.g. hydrating from a fetch) is never saved back. */
  savedValue: string;
  save: (value: string) => Promise<void>;
  /** A value that fails this is never sent (e.g. an empty name). */
  isValid?: (value: string) => boolean;
  /** Quiet time after the last keystroke before saving. */
  delayMs?: number;
}

interface UseAutoSaveResult {
  state: AutoSaveState;
  error: string | null;
  /** Saves now if there's an unsaved valid change. Safe to call any time. */
  flush: () => Promise<void>;
}

export const AUTO_SAVE_DELAY_MS = 1500;

/**
 * Autosave for a text field, the way settings screens commonly do it: save once
 * typing pauses (debounce), and right away when the app goes to the background
 * or the screen unmounts, so nothing typed is lost. Saves never overlap: a change
 * made while one is in flight is saved after it.
 */
export function useAutoSave({
  value,
  savedValue,
  save,
  isValid = () => true,
  delayMs = AUTO_SAVE_DELAY_MS,
}: UseAutoSaveOptions): UseAutoSaveResult {
  const [state, setState] = useState<AutoSaveState>('idle');
  const [error, setError] = useState<string | null>(null);

  const lastSavedRef = useRef(savedValue);
  const latestRef = useRef(value);
  const saveRef = useRef(save);
  const isValidRef = useRef(isValid);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    latestRef.current = value;
    saveRef.current = save;
    isValidRef.current = isValid;
  });

  // Declared before the value effect so a hydration that sets both together
  // is recorded as already saved before the value is compared.
  useEffect(() => {
    lastSavedRef.current = savedValue;
  }, [savedValue]);

  const flush = useCallback(async (): Promise<void> => {
    clearTimer(timerRef);
    // The in-flight save picks up the latest value when it finishes.
    if (inFlightRef.current) return inFlightRef.current;

    const run = (async () => {
      // Loops while the user typed more during the previous save.
      for (;;) {
        const target = latestRef.current;
        if (target === lastSavedRef.current || !isValidRef.current(target)) return;
        setState('saving');
        setError(null);
        try {
          await saveRef.current(target);
          lastSavedRef.current = target;
          setState('saved');
        } catch (err) {
          setState('error');
          setError(err instanceof Error ? err.message : 'Please try again.');
          return;
        }
      }
    })().finally(() => {
      inFlightRef.current = null;
    });
    inFlightRef.current = run;
    return run;
  }, []);

  useEffect(() => {
    if (inFlightRef.current) return; // picked up when the current save ends
    clearTimer(timerRef);
    if (value === lastSavedRef.current || !isValid(value)) {
      setState((prev) => (prev === 'pending' ? 'idle' : prev));
      return;
    }
    setState('pending');
    timerRef.current = setTimeout(() => void flush(), delayMs);
    // isValid is read through its ref in flush; only a new value restarts the wait.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value, delayMs, flush]);

  // Leaving the app: save now, since the OS may suspend us before the timer fires.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next !== 'active') void flush();
    });
    return () => sub.remove();
  }, [flush]);

  // Leaving the screen: the request outlives the unmount.
  useEffect(
    () => () => {
      void flush();
    },
    [flush],
  );

  return { state, error, flush };
}

function clearTimer(timerRef: { current: ReturnType<typeof setTimeout> | null }) {
  if (timerRef.current) {
    clearTimeout(timerRef.current);
    timerRef.current = null;
  }
}
