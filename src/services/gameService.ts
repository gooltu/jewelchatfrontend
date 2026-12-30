import { getGiftCatalog } from '../gameserver/giftCatalogApi';
import { redeemGift as redeemGiftApi } from '../gameserver/redeemGiftApi';
import { store } from '../store';
import {
  giftCatalogFailed,
  giftCatalogLoading,
  giftCatalogReceived,
  giftModalitySelected,
  giftTabSelected,
  giftWon,
} from '../store/slices/giftCatalogSlice';
import { newRedeemRequestId } from '../utils/giftCatalog';
import { refreshGameState } from './authService';
import { refreshAiWallet } from './aiService';
import type { AiModality, Gift, GiftTab, RedeemGiftResult } from '@app-types/gifts';
import type { ProfileSummary } from '@app-types/game';

/**
 * Mediates the Game/Profile tabs' access to game data that isn't owned by
 * authService: the Game tab's gift catalog (`gameserver/giftCatalogApi.ts`,
 * cached in `store/slices/giftCatalogSlice.ts`) and winning a gift. The
 * profile summary is still static mock data.
 */

let catalogInFlight: Promise<void> | null = null;

/**
 * Best-effort: re-fetches the gift catalog. No-ops if not signed in; one
 * fetch at a time; a failure keeps the last list.
 */
export function refreshGiftCatalog(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return Promise.resolve();
  if (catalogInFlight) return catalogInFlight;
  store.dispatch(giftCatalogLoading());
  catalogInFlight = getGiftCatalog()
    .then((gifts) => {
      store.dispatch(gifts ? giftCatalogReceived(gifts) : giftCatalogFailed());
    })
    .catch((err: unknown) => {
      if (__DEV__) console.log('[gameService] getGiftCatalog failed', err);
      store.dispatch(giftCatalogFailed());
    })
    .finally(() => {
      catalogInFlight = null;
    });
  return catalogInFlight;
}

export function selectGiftTab(tab: GiftTab): void {
  store.dispatch(giftTabSelected(tab));
}

export function selectGiftModality(modality: AiModality): void {
  store.dispatch(giftModalitySelected(modality));
}

/** Opens the Game tab on its AI credits tab next time it shows (e.g. from "Win more answers"). */
export function showAiGifts(modality: AiModality = 'text'): void {
  store.dispatch(giftTabSelected('ai'));
  store.dispatch(giftModalitySelected(modality));
}

type RedeemFailure = Extract<RedeemGiftResult, { ok: false }>;

const REDEEM_MESSAGES: Record<RedeemFailure['code'], string> = {
  level_too_low: "You haven't reached the level for this gift yet.",
  missing_jewels: "You don't have all the jewels for this gift yet.",
  sold_out: 'This gift is out of stock.',
  already_won: 'You already won this gift.',
  weekly_limit: "You've won this gift as often as you can this week.",
  not_available: "This gift can't be won yet.",
  not_found: 'This gift is no longer available.',
  network: "Couldn't reach JewelChat. Check your connection and try again.",
  unknown: "Couldn't win this gift. Please try again.",
};

/** The text to show for a failed win. */
export function redeemErrorMessage(result: RedeemFailure): string {
  return REDEEM_MESSAGES[result.code];
}

/**
 * Wins `gift`. One request id per call: the retry after a network failure
 * reuses it, so a lost response never spends twice. On success the game
 * state (jewels, diamonds, coins), the catalog and, for an AI gift, the AI
 * wallet are refreshed in the background.
 */
export async function redeemGift(gift: Gift): Promise<RedeemGiftResult> {
  const requestId = newRedeemRequestId();
  let result: RedeemGiftResult;
  try {
    result = await redeemGiftApi(gift.id, requestId);
    if (!result.ok && result.code === 'network') result = await redeemGiftApi(gift.id, requestId);
  } catch (err) {
    if (__DEV__) console.log('[gameService] redeemGift failed', err);
    result = { ok: false, code: 'unknown', message: '' };
  }

  if (result.ok) {
    store.dispatch(
      giftWon({ giftId: gift.id, owned: result.owned, setOwnedCount: result.setOwnedCount }),
    );
    void refreshGameState();
    void refreshGiftCatalog();
    if (gift.kind === 'ai_credit') void refreshAiWallet();
  } else if (result.code !== 'network') {
    // The server's view changed (level, stock, cap): show it.
    void refreshGiftCatalog();
  }
  return result;
}

export function getProfileSummary(): ProfileSummary {
  return { username: 'disha' };
}
