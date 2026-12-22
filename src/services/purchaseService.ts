import { Platform } from 'react-native';
import {
  ErrorCode,
  fetchProducts,
  getAvailablePurchases,
  initConnection,
  purchaseErrorListener,
  purchaseUpdatedListener,
  requestPurchase,
  type Purchase,
} from 'expo-iap';
import { verifyPlayPurchase } from '../gameserver/verifyPlayPurchaseApi';
import { store } from '../store';
import {
  purchaseFinished,
  purchaseStarted,
  purchaseStoreLoading,
  purchaseStoreReady,
  purchaseStoreUnavailable,
} from '../store/slices/purchasesSlice';
import { refreshGameState } from './authService';
import { withLoading } from './loadingService';
import {
  getPurchaseProduct,
  PURCHASE_PRODUCT_IDS,
  type PurchaseProductId,
} from './purchaseCatalog';

/**
 * Google Play one-time purchases of diamonds and coins (Android only).
 *
 * The server owns crediting: every purchase token goes to
 * POST /iap/google/verify, which checks it with Google, credits it once and
 * then consumes it. This app never calls `finishTransaction`, so a purchase
 * the server hasn't credited yet stays unconsumed in Play and shows up again
 * in `getAvailablePurchases` (`recoverUnfinishedPurchases`), e.g. after the
 * app was killed mid-purchase, the server was unreachable, or a pending
 * (cash) payment completed. Each purchase carries the user id as Play's
 * obfuscatedAccountId, which the server checks, and which lets its RTDN
 * webhook credit a purchase the app never reported.
 */

export type PurchaseOutcome =
  | { kind: 'credited'; productId: PurchaseProductId }
  /** Play accepted the order but the payment isn't complete; credited once it is. */
  | { kind: 'pending' }
  | { kind: 'cancelled' }
  /** An earlier, unfinished purchase of the same product was credited instead. */
  | { kind: 'recovered' }
  | { kind: 'failed'; message: string };

const NETWORK_FAILURE_MESSAGE =
  "Couldn't reach JewelChat. Your payment is safe and will be added to your wallet next time you open your profile.";

let connection: Promise<boolean> | null = null;
let inFlight: { productId: PurchaseProductId; resolve: (outcome: PurchaseOutcome) => void } | null =
  null;
const verifications = new Map<string, Promise<PurchaseOutcome>>();
let recovering: Promise<void> | null = null;

function isAndroid(): boolean {
  return Platform.OS === 'android';
}

/** Opens the Play Billing connection and registers the purchase listeners, once. False when Play isn't available. */
function ensureConnected(): Promise<boolean> {
  if (!isAndroid()) return Promise.resolve(false);
  if (!connection) {
    connection = (async () => {
      try {
        await initConnection();
        purchaseUpdatedListener((purchase) => void onPurchaseUpdated(purchase));
        purchaseErrorListener((error) => void onPurchaseError(error));
        return true;
      } catch (err) {
        if (__DEV__) console.log('[purchase] initConnection failed', err);
        connection = null;
        return false;
      }
    })();
  }
  return connection;
}

function settle(outcome: PurchaseOutcome): void {
  const pending = inFlight;
  inFlight = null;
  pending?.resolve(outcome);
}

function currentUserId(): string | null {
  const { auth } = store.getState();
  return auth.status === 'signedIn' ? auth.userId : null;
}

/**
 * Sends one Play purchase to the server, at most once at a time per token.
 * Shows the global loading panel only when the user is waiting on it.
 */
function creditPurchase(purchase: Purchase): Promise<PurchaseOutcome> {
  const product = getPurchaseProduct(purchase.productId);
  if (!product) return Promise.resolve({ kind: 'failed', message: 'Unknown product.' });
  if (purchase.purchaseState === 'pending') return Promise.resolve({ kind: 'pending' });
  const token = purchase.purchaseToken;
  if (!token)
    return Promise.resolve({ kind: 'failed', message: 'Google Play sent no purchase token.' });

  const running = verifications.get(token);
  if (running) return running;

  const userWaiting = inFlight?.productId === product.productId;
  const verify = async (): Promise<PurchaseOutcome> => {
    try {
      const result = await verifyPlayPurchase(product.productId, token);
      if (result.kind === 'pending') return { kind: 'pending' };
      if (result.kind === 'rejected') {
        if (__DEV__) console.log('[purchase] rejected by server', result);
        return { kind: 'failed', message: result.message };
      }
      await refreshGameState();
      return { kind: 'credited', productId: product.productId };
    } catch (err) {
      if (__DEV__) console.log('[purchase] verify failed', err);
      return { kind: 'failed', message: NETWORK_FAILURE_MESSAGE };
    }
  };

  const promise = (userWaiting ? withLoading(verify, 'Adding to your wallet…') : verify()).finally(
    () => verifications.delete(token),
  );
  verifications.set(token, promise);
  return promise;
}

async function onPurchaseUpdated(purchase: Purchase): Promise<void> {
  const outcome = await creditPurchase(purchase);
  if (inFlight?.productId === purchase.productId) settle(outcome);
}

async function onPurchaseError(error: { code?: unknown; message?: string }): Promise<void> {
  if (!inFlight) return;
  switch (error.code) {
    case ErrorCode.UserCancelled:
      settle({ kind: 'cancelled' });
      return;
    case ErrorCode.Pending:
    case ErrorCode.DeferredPayment:
      settle({ kind: 'pending' });
      return;
    case ErrorCode.AlreadyOwned: {
      // Play won't sell a consumable again until the last one is consumed,
      // which happens once the server credits it.
      const productId = inFlight.productId;
      const credited = await recoverUnfinishedPurchases();
      settle(
        credited.includes(productId)
          ? { kind: 'recovered' }
          : { kind: 'failed', message: NETWORK_FAILURE_MESSAGE },
      );
      return;
    }
    default:
      settle({ kind: 'failed', message: error.message || 'The purchase did not go through.' });
  }
}

/**
 * Profile-tab focus: connects to Play, loads the localized prices (once per
 * launch, or again after a failure), and credits any unfinished purchases.
 * A no-op on iOS, which marks the store unavailable.
 */
export async function prepareStore(): Promise<void> {
  const { status } = store.getState().purchases;
  if (status === 'loading') return;
  const needsProducts = status !== 'ready';
  if (needsProducts) store.dispatch(purchaseStoreLoading());

  if (!(await ensureConnected())) {
    store.dispatch(purchaseStoreUnavailable());
    return;
  }

  if (needsProducts) {
    try {
      const products = await fetchProducts({ skus: PURCHASE_PRODUCT_IDS, type: 'in-app' });
      const prices: Record<string, string> = {};
      for (const product of products ?? []) {
        if (getPurchaseProduct(product.id)) prices[product.id] = product.displayPrice;
      }
      store.dispatch(
        Object.keys(prices).length ? purchaseStoreReady(prices) : purchaseStoreUnavailable(),
      );
    } catch (err) {
      if (__DEV__) console.log('[purchase] fetchProducts failed', err);
      store.dispatch(purchaseStoreUnavailable());
    }
  }

  void recoverUnfinishedPurchases();
}

/**
 * Opens the Play purchase sheet for one product and resolves once the
 * purchase is credited, pending, cancelled or failed. One purchase at a time.
 */
export async function buy(productId: PurchaseProductId): Promise<PurchaseOutcome> {
  const userId = currentUserId();
  if (!userId) return { kind: 'failed', message: 'Sign in to buy.' };
  if (inFlight || store.getState().purchases.buyingProductId) {
    return { kind: 'failed', message: 'Another purchase is still in progress.' };
  }
  if (!(await ensureConnected())) {
    return { kind: 'failed', message: 'Google Play is not available on this device.' };
  }

  store.dispatch(purchaseStarted(productId));
  try {
    return await new Promise<PurchaseOutcome>((resolve) => {
      inFlight = { productId, resolve };
      requestPurchase({
        request: { google: { skus: [productId], obfuscatedAccountId: userId } },
        type: 'in-app',
      }).catch((err: { code?: unknown; message?: string }) => void onPurchaseError(err ?? {}));
    });
  } finally {
    store.dispatch(purchaseFinished());
  }
}

/**
 * Credits every purchase Play still holds unconsumed for this user. Safe to
 * call any time; concurrent calls share one run. Resolves with the product
 * ids that were credited.
 */
export function recoverUnfinishedPurchases(): Promise<PurchaseProductId[]> {
  const run = (async (): Promise<PurchaseProductId[]> => {
    if (recovering) await recovering;
    const userId = currentUserId();
    if (!userId || !(await ensureConnected())) return [];
    const credited: PurchaseProductId[] = [];
    try {
      const purchases = await getAvailablePurchases();
      for (const purchase of purchases ?? []) {
        if (!getPurchaseProduct(purchase.productId) || purchase.purchaseState !== 'purchased') {
          continue;
        }
        // Bought while someone else was signed in on this device: theirs to claim.
        const owner =
          'obfuscatedAccountIdAndroid' in purchase ? purchase.obfuscatedAccountIdAndroid : null;
        if (owner && owner !== userId) continue;
        const outcome = await creditPurchase(purchase);
        if (outcome.kind === 'credited') credited.push(outcome.productId);
      }
    } catch (err) {
      if (__DEV__) console.log('[purchase] recovery failed', err);
    }
    return credited;
  })();
  const done = run.then(() => undefined);
  recovering = done;
  void done.finally(() => {
    if (recovering === done) recovering = null;
  });
  return run;
}
