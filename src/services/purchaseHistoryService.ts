import {
  getPurchaseHistory,
  type PurchaseGrant,
  type PurchaseHistoryEntry,
  type PurchaseHistoryPage,
} from '../gameserver/purchaseHistoryApi';

export type { PurchaseHistoryEntry, PurchaseHistoryPage };

/**
 * Settings › Transaction history: the user's diamond and coin purchases, as
 * the server recorded them when it credited each one (see purchaseService).
 * Read straight from the server on each open, never cached: it's the
 * server's ledger, and it also lists purchases this device never saw (made
 * on another phone, or credited by the RTDN webhook).
 */
export function fetchPurchaseHistoryPage(before?: number): Promise<PurchaseHistoryPage> {
  return getPurchaseHistory(before);
}

/** "10 diamonds", "1 diamond", "500 coins", "5 diamonds + 50 coins". */
export function describeGrant(grant: PurchaseGrant): string {
  const parts: string[] = [];
  if (grant.diamonds) parts.push(`${grant.diamonds} diamond${grant.diamonds === 1 ? '' : 's'}`);
  if (grant.coins) parts.push(`${grant.coins} coin${grant.coins === 1 ? '' : 's'}`);
  return parts.length > 0 ? parts.join(' + ') : 'Purchase';
}

/** Which icon a row shows: diamond if it granted any diamonds, else coin. */
export function grantKind(grant: PurchaseGrant): 'diamond' | 'coin' {
  return grant.diamonds ? 'diamond' : 'coin';
}

/** "24 Dec 2026, 3:05 pm" in the device's locale. */
export function formatPurchaseTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

/** Merges a fetched page into what's shown, dropping any duplicate ids. */
export function appendPage(
  shown: PurchaseHistoryEntry[],
  page: PurchaseHistoryEntry[],
): PurchaseHistoryEntry[] {
  const seen = new Set(shown.map((p) => p.id));
  return [...shown, ...page.filter((p) => !seen.has(p.id))];
}
