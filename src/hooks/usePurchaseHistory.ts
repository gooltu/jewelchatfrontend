import { useCallback, useEffect, useRef, useState } from 'react';
import {
  appendPage,
  fetchPurchaseHistoryPage,
  type PurchaseHistoryEntry,
} from '@services/purchaseHistoryService';

export interface PurchaseHistoryState {
  purchases: PurchaseHistoryEntry[];
  /** First page still loading (nothing to show yet). */
  loading: boolean;
  refreshing: boolean;
  loadingMore: boolean;
  /** The last load failed; `purchases` keeps whatever was already shown. */
  error: string | null;
  hasMore: boolean;
  refresh: () => void;
  loadMore: () => void;
}

/** Pages through GET /iap/purchases for TransactionHistoryScreen. */
export function usePurchaseHistory(): PurchaseHistoryState {
  const [purchases, setPurchases] = useState<PurchaseHistoryEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  // Bumped by refresh, so a page that lands after it is dropped.
  const generation = useRef(0);
  const busy = useRef(false);
  const mounted = useRef(true);

  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  const loadFirstPage = useCallback(async (isRefresh: boolean) => {
    const gen = ++generation.current;
    busy.current = true;
    if (isRefresh) setRefreshing(true);
    try {
      const page = await fetchPurchaseHistoryPage();
      if (!mounted.current || gen !== generation.current) return;
      setPurchases(page.purchases);
      setHasMore(page.hasMore);
      setError(null);
    } catch {
      if (!mounted.current || gen !== generation.current) return;
      setError("Couldn't load your purchases. Check your connection and try again.");
    } finally {
      if (mounted.current && gen === generation.current) {
        busy.current = false;
        setLoading(false);
        setRefreshing(false);
        setLoadingMore(false);
      }
    }
  }, []);

  useEffect(() => {
    // Initial server read on mount, as in useBlockedContacts.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void loadFirstPage(false);
  }, [loadFirstPage]);

  const refresh = useCallback(() => void loadFirstPage(true), [loadFirstPage]);

  const loadMore = useCallback(() => {
    const last = purchases[purchases.length - 1];
    if (busy.current || !hasMore || !last) return;
    const gen = generation.current;
    busy.current = true;
    setLoadingMore(true);
    void fetchPurchaseHistoryPage(last.id)
      .then((page) => {
        if (!mounted.current || gen !== generation.current) return;
        setPurchases((shown) => appendPage(shown, page.purchases));
        setHasMore(page.hasMore);
        setError(null);
      })
      .catch(() => {
        if (!mounted.current || gen !== generation.current) return;
        setError("Couldn't load more purchases.");
      })
      .finally(() => {
        if (mounted.current && gen === generation.current) {
          busy.current = false;
          setLoadingMore(false);
        }
      });
  }, [purchases, hasMore]);

  return { purchases, loading, refreshing, loadingMore, error, hasMore, refresh, loadMore };
}
