import { isAxiosError } from 'axios';
import { gameserverClient } from './client';
import type { RedeemGiftErrorCode, RedeemGiftResult } from '../types/gifts';

interface RedeemGiftResponse {
  error: boolean;
  code?: string;
  message?: string;
  diamonds?: number;
  coins?: number;
  owned?: number;
  setOwnedCount?: number;
}

const KNOWN_CODES: RedeemGiftErrorCode[] = [
  'level_too_low',
  'missing_jewels',
  'sold_out',
  'already_won',
  'weekly_limit',
  'not_available',
  'not_found',
];

function failure(body: RedeemGiftResponse | undefined): RedeemGiftResult {
  const code = KNOWN_CODES.find((c) => c === body?.code) ?? 'unknown';
  return { ok: false, code, message: body?.message ?? '' };
}

/**
 * Wraps POST /gifts/redeem. `requestId` is made once per tap on Win: a retry
 * with the same id returns the first result, so a dropped response never
 * spends twice. A refusal (4xx with `{error, code}`) comes back as
 * `{ ok: false }`; a network failure as `{ ok: false, code: 'network' }`.
 */
export async function redeemGift(giftId: number, requestId: string): Promise<RedeemGiftResult> {
  try {
    const { data } = await gameserverClient.post<RedeemGiftResponse>('/gifts/redeem', {
      giftId,
      requestId,
    });
    if (data.error) return failure(data);
    return {
      ok: true,
      diamonds: data.diamonds ?? 0,
      coins: data.coins ?? 0,
      owned: data.owned,
      setOwnedCount: data.setOwnedCount,
    };
  } catch (err) {
    if (isAxiosError(err) && err.response) {
      const body = err.response.data as RedeemGiftResponse | undefined;
      if (body?.error) return failure(body);
    }
    if (isAxiosError(err) && !err.response) return { ok: false, code: 'network', message: '' };
    throw err;
  }
}
