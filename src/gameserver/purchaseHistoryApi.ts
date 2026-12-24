import { gameserverClient } from './client';

/** What a purchase credited, as the server's `utils/iapCatalog.js` grant keys (already × quantity). */
export interface PurchaseGrant {
  diamonds?: number;
  coins?: number;
}

export interface PurchaseHistoryEntry {
  /** Server row id; also the `before` cursor for the next page. */
  id: number;
  productId: string;
  /** Play's order id ("GPA.…"); null for some test purchases. */
  orderId: string | null;
  quantity: number;
  grant: PurchaseGrant;
  /** `revoked` = refunded or charged back, and the items were taken back. */
  status: 'credited' | 'revoked';
  /** A Play license-tester purchase; no money changed hands. */
  isTest: boolean;
  /** ISO timestamp. */
  purchaseTime: string;
  revokedAt: string | null;
}

interface PurchaseHistoryResponse {
  error: boolean;
  message?: string;
  purchases?: PurchaseHistoryEntry[];
  hasMore?: boolean;
}

export interface PurchaseHistoryPage {
  purchases: PurchaseHistoryEntry[];
  hasMore: boolean;
}

/**
 * Wraps GET /iap/purchases?before=&limit= — the signed-in user's Google Play
 * purchases of diamonds and coins, newest first, refunded ones included.
 * Pass the last entry's `id` as `before` for the next page. Throws on a
 * network error or an `{ error: true }` response.
 */
export async function getPurchaseHistory(before?: number): Promise<PurchaseHistoryPage> {
  const { data } = await gameserverClient.get<PurchaseHistoryResponse>('/iap/purchases', {
    params: before !== undefined ? { before } : undefined,
  });
  if (data.error || !Array.isArray(data.purchases)) {
    throw new Error(data.message ?? "Couldn't load your purchases");
  }
  return { purchases: data.purchases, hasMore: data.hasMore === true };
}
