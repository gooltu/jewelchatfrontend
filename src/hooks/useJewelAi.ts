import { useCallback, useEffect, useRef, useState } from 'react';
import { Keyboard, Platform } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAppSelector } from '@store/hooks';
import * as aiService from '@services/aiService';
import type { AiLedgerEntry, AiMessage, AiThread } from '@app-types/ai';

/** Jewel AI's Redux state: availability, catalog, wallet and the answer in flight. */
export function useJewelAi() {
  const availability = useAppSelector((s) => s.ai.availability);
  const models = useAppSelector((s) => s.ai.models);
  const wallet = useAppSelector((s) => s.ai.wallet);
  const active = useAppSelector((s) => s.ai.active);
  return { availability, models, wallet, active, enabled: availability === 'enabled' };
}

/**
 * Loads the catalog once per mount (and the wallet when `withWallet`), so an
 * AI screen always shows fresh balances. Server errors keep what's shown.
 */
export function useLoadJewelAi(options: { withWallet?: boolean } = {}): void {
  const withWallet = options.withWallet ?? false;
  useEffect(() => {
    void aiService.refreshAiCatalog();
    if (withWallet) void aiService.refreshAiWallet();
  }, [withWallet]);
}

/** Jewel AI threads of this account, reloaded whenever a thread or message changes. */
export function useAiThreads(): { threads: AiThread[]; loading: boolean } {
  const version = useAppSelector((s) => s.ai.threadsVersion);
  const [threads, setThreads] = useState<AiThread[]>([]);
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    let cancelled = false;
    void aiService
      .listThreads()
      .then((rows) => {
        if (!cancelled) setThreads(rows);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [version]);
  return { threads, loading };
}

/** One thread and its messages (oldest first), reloaded on every change. */
export function useAiThread(threadId: number | null): {
  thread: AiThread | null;
  messages: AiMessage[];
  loading: boolean;
} {
  const version = useAppSelector((s) => s.ai.threadsVersion);
  const [thread, setThread] = useState<AiThread | null>(null);
  const [messages, setMessages] = useState<AiMessage[]>([]);
  const [loading, setLoading] = useState(threadId !== null);
  useEffect(() => {
    if (threadId === null) {
      // No thread until the first question creates one.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      setLoading(false);
      return;
    }
    let cancelled = false;
    void Promise.all([aiService.getThread(threadId), aiService.getThreadMessages(threadId)])
      .then(([t, rows]) => {
        if (cancelled) return;
        setThread(t);
        setMessages(rows);
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [threadId, version]);
  return { thread, messages, loading };
}

export interface AiHistoryState {
  entries: AiLedgerEntry[];
  loading: boolean;
  loadingMore: boolean;
  error: string | null;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
}

/** Pages through GET /ai/wallet/history for the wallet screen (newest first). */
export function useAiHistory(): AiHistoryState {
  const [entries, setEntries] = useState<AiLedgerEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const generation = useRef(0);
  const busy = useRef(false);
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const load = useCallback(async (before?: number) => {
    const gen = before === undefined ? ++generation.current : generation.current;
    busy.current = true;
    if (before !== undefined) setLoadingMore(true);
    try {
      const page = await aiService.fetchAiHistoryPage(before);
      if (!mounted.current || gen !== generation.current) return;
      setEntries((shown) => {
        if (before === undefined) return page.entries;
        const seen = new Set(shown.map((e) => e.id));
        return [...shown, ...page.entries.filter((e) => !seen.has(e.id))];
      });
      setHasMore(page.hasMore);
      setError(null);
    } catch {
      if (mounted.current && gen === generation.current) {
        setError("Couldn't load your history. Check your connection and try again.");
      }
    } finally {
      if (mounted.current && gen === generation.current) {
        busy.current = false;
        setLoading(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    // Initial server read on mount, as in usePurchaseHistory.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);

  const refresh = useCallback(() => void load(), [load]);
  const loadMore = useCallback(() => {
    const last = entries[entries.length - 1];
    if (busy.current || !hasMore || !last) return;
    void load(last.id);
  }, [entries, hasMore, load]);

  return { entries, loading, loadingMore, error, hasMore, refresh, loadMore };
}

/**
 * Bottom padding that keeps a screen's own composer above the keyboard: the
 * keyboard's height less the bottom safe-area inset it covers. (The chat
 * composer is the design system's ChatInputBar, which does this itself.)
 */
export function useKeyboardInset(): number {
  const insets = useSafeAreaInsets();
  const [height, setHeight] = useState(0);
  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const show = Keyboard.addListener(showEvent, (e) => setHeight(e.endCoordinates.height));
    const hide = Keyboard.addListener(hideEvent, () => setHeight(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  return Math.max(0, height - insets.bottom);
}
