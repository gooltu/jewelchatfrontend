import { isAxiosError } from 'axios';
import { gameserverClient } from './client';

interface VerifyPlayPurchaseResponse {
  error: boolean;
  message?: string;
  credited?: boolean;
  pending?: boolean;
  alreadyProcessed?: boolean;
}

export type VerifyPlayPurchaseResult =
  | { kind: 'credited'; alreadyProcessed: boolean }
  | { kind: 'pending' }
  | { kind: 'rejected'; status: number; message: string };

/**
 * Wraps POST /iap/google/verify { productId, purchaseToken }. The server
 * re-fetches the purchase from Google, credits it once (idempotent per token)
 * and then consumes it; the app never consumes.
 *
 * - 200 `{ credited: true, alreadyProcessed }`: credited now or earlier.
 * - 202 `{ pending: true }`: the payment isn't complete yet (e.g. cash).
 * - 400/403/409 `{ error: true, message }`: will never be credited (invalid
 *   token, another account's purchase, refunded, consumed elsewhere).
 *
 * Throws on network errors and 5xx (503 = billing not configured on the
 * server): the purchase stays unconsumed in Play and is retried by
 * `purchaseService.recoverUnfinishedPurchases`.
 */
export async function verifyPlayPurchase(
  productId: string,
  purchaseToken: string,
): Promise<VerifyPlayPurchaseResult> {
  try {
    const { data, status } = await gameserverClient.post<VerifyPlayPurchaseResponse>(
      '/iap/google/verify',
      { productId, purchaseToken },
    );
    if (status === 202 || data.pending) return { kind: 'pending' };
    if (data.error || !data.credited) {
      return { kind: 'rejected', status, message: data.message ?? 'Purchase was not accepted' };
    }
    return { kind: 'credited', alreadyProcessed: data.alreadyProcessed === true };
  } catch (err) {
    const status = isAxiosError(err) ? err.response?.status : undefined;
    const body = isAxiosError(err)
      ? (err.response?.data as VerifyPlayPurchaseResponse | undefined)
      : undefined;
    if (status !== undefined && status >= 400 && status < 500 && status !== 401 && body?.error) {
      return { kind: 'rejected', status, message: body.message ?? 'Purchase was not accepted' };
    }
    throw err;
  }
}
