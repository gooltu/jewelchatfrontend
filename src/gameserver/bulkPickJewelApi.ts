import { isAxiosError } from 'axios';
import { gameserverClient } from './client';
import type { PickedJewel } from '../types/game';

interface BulkPickJewelResponse {
  error: boolean;
  message?: string;
}

/**
 * HTTP statuses that mean the game server itself never judged the picks: 401 is an
 * auth problem (the client refreshes or signs out), and 502/503/504 come from the
 * proxy in front of a server that is down or slow. These throw like a network
 * failure, so the picks stay queued.
 */
const NOT_JUDGED_STATUSES = new Set([401, 502, 503, 504]);

/**
 * Wraps POST /bulkPickJewelVerified.
 * - `'credited'`: the server accepted the batch.
 * - `'refused'`: the server answered and rejected it, either `{error: true}` or an
 *   HTTP error such as the 500 for a code it can't verify.
 * - Throws when no verdict came back (offline, timeout, 401, gateway errors).
 */
export async function bulkPickJewel(jewelarray: PickedJewel[]): Promise<'credited' | 'refused'> {
  try {
    const { data } = await gameserverClient.post<BulkPickJewelResponse>('/bulkPickJewelVerified', {
      jewelarray,
    });
    return data.error ? 'refused' : 'credited';
  } catch (err) {
    if (isAxiosError(err) && err.response && !NOT_JUDGED_STATUSES.has(err.response.status)) {
      return 'refused';
    }
    throw err;
  }
}
