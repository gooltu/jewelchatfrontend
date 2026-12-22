import { Platform } from 'react-native';
import * as iap from 'expo-iap';
import { verifyPlayPurchase } from '../gameserver/verifyPlayPurchaseApi';
import { store } from '../store';
import purchasesReducer from '../store/slices/purchasesSlice';
import { refreshGameState } from './authService';

jest.mock('expo-iap', () => ({
  ErrorCode: {
    UserCancelled: 'user-cancelled',
    Pending: 'pending',
    DeferredPayment: 'deferred-payment',
    AlreadyOwned: 'already-owned',
    Unknown: 'unknown',
  },
  initConnection: jest.fn(),
  fetchProducts: jest.fn(),
  getAvailablePurchases: jest.fn(),
  requestPurchase: jest.fn(),
  purchaseUpdatedListener: jest.fn(),
  purchaseErrorListener: jest.fn(),
}));
jest.mock('../gameserver/verifyPlayPurchaseApi', () => ({ verifyPlayPurchase: jest.fn() }));
jest.mock('./authService', () => ({ refreshGameState: jest.fn() }));
jest.mock('./loadingService', () => ({ withLoading: (fn: () => Promise<unknown>) => fn() }));
jest.mock('../store', () => ({ store: { getState: jest.fn(), dispatch: jest.fn() } }));

const mocked = {
  initConnection: iap.initConnection as jest.Mock,
  fetchProducts: iap.fetchProducts as jest.Mock,
  getAvailablePurchases: iap.getAvailablePurchases as jest.Mock,
  requestPurchase: iap.requestPurchase as jest.Mock,
  purchaseUpdatedListener: iap.purchaseUpdatedListener as jest.Mock,
  purchaseErrorListener: iap.purchaseErrorListener as jest.Mock,
  verify: verifyPlayPurchase as jest.MockedFunction<typeof verifyPlayPurchase>,
  refreshGameState: refreshGameState as jest.Mock,
};

type Service = typeof import('./purchaseService');
let service: Service;
let purchases: ReturnType<typeof purchasesReducer>;
let onUpdated: (purchase: unknown) => void;
let onError: (error: unknown) => void;

function purchase(productId: string, overrides: Record<string, unknown> = {}) {
  return {
    productId,
    purchaseToken: `tok-${productId}`,
    purchaseState: 'purchased',
    obfuscatedAccountIdAndroid: '42',
    ...overrides,
  };
}

const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

beforeEach(() => {
  jest.clearAllMocks();
  Platform.OS = 'android';
  purchases = purchasesReducer(undefined, { type: '@@INIT' });
  (store.getState as jest.Mock).mockImplementation(() => ({
    auth: { status: 'signedIn', userId: '42' },
    purchases,
  }));
  (store.dispatch as jest.Mock).mockImplementation((action) => {
    purchases = purchasesReducer(purchases, action);
    return action;
  });
  mocked.initConnection.mockResolvedValue(true);
  mocked.purchaseUpdatedListener.mockImplementation((fn) => {
    onUpdated = fn;
    return { remove: jest.fn() };
  });
  mocked.purchaseErrorListener.mockImplementation((fn) => {
    onError = fn;
    return { remove: jest.fn() };
  });
  mocked.fetchProducts.mockResolvedValue([
    { id: 'diamonds_5', displayPrice: '₹99.00' },
    { id: 'coins_50', displayPrice: '₹49.00' },
    { id: 'something_else', displayPrice: '₹1.00' },
  ]);
  mocked.getAvailablePurchases.mockResolvedValue([]);
  mocked.requestPurchase.mockResolvedValue(null);
  mocked.verify.mockResolvedValue({ kind: 'credited', alreadyProcessed: false });
  // A fresh module per test: its Play connection and in-flight state are module-level.
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    service = require('./purchaseService');
  });
});

describe('prepareStore', () => {
  it('loads the localized prices of our products only', async () => {
    await service.prepareStore();
    expect(mocked.fetchProducts).toHaveBeenCalledWith({
      skus: ['diamond_1', 'diamonds_5', 'diamonds_10', 'coins_50', 'coins_100', 'coins_500'],
      type: 'in-app',
    });
    expect(purchases).toMatchObject({
      status: 'ready',
      prices: { diamonds_5: '₹99.00', coins_50: '₹49.00' },
    });
  });

  it('is unavailable on iOS without touching Play', async () => {
    Platform.OS = 'ios';
    await service.prepareStore();
    expect(purchases.status).toBe('unavailable');
    expect(mocked.initConnection).not.toHaveBeenCalled();
  });

  it('is unavailable when Play returns none of our products, and retries next time', async () => {
    mocked.fetchProducts.mockResolvedValueOnce([]);
    await service.prepareStore();
    expect(purchases.status).toBe('unavailable');
    await service.prepareStore();
    expect(purchases.status).toBe('ready');
    expect(mocked.initConnection).toHaveBeenCalledTimes(1);
  });

  it('credits unfinished purchases of this user, skipping pending, foreign and unknown ones', async () => {
    mocked.getAvailablePurchases.mockResolvedValue([
      purchase('diamonds_5'),
      purchase('coins_50', { purchaseState: 'pending' }),
      purchase('coins_100', { obfuscatedAccountIdAndroid: '7' }),
      purchase('premium_sub'),
    ]);
    await service.prepareStore();
    await flush();
    expect(mocked.verify).toHaveBeenCalledTimes(1);
    expect(mocked.verify).toHaveBeenCalledWith('diamonds_5', 'tok-diamonds_5');
    expect(mocked.refreshGameState).toHaveBeenCalled();
  });
});

describe('buy', () => {
  it('requests the product with the user id and resolves once the server credits it', async () => {
    const result = service.buy('diamonds_5');
    await flush();
    expect(mocked.requestPurchase).toHaveBeenCalledWith({
      request: { google: { skus: ['diamonds_5'], obfuscatedAccountId: '42' } },
      type: 'in-app',
    });
    expect(purchases.buyingProductId).toBe('diamonds_5');

    onUpdated(purchase('diamonds_5'));
    await expect(result).resolves.toEqual({ kind: 'credited', productId: 'diamonds_5' });
    expect(mocked.verify).toHaveBeenCalledWith('diamonds_5', 'tok-diamonds_5');
    expect(mocked.refreshGameState).toHaveBeenCalled();
    expect(purchases.buyingProductId).toBeNull();
  });

  it('a cancel resolves cancelled without contacting the server', async () => {
    const result = service.buy('coins_50');
    await flush();
    onError({ code: 'user-cancelled', message: 'cancelled' });
    await expect(result).resolves.toEqual({ kind: 'cancelled' });
    expect(mocked.verify).not.toHaveBeenCalled();
  });

  it('a pending payment resolves pending without crediting', async () => {
    const result = service.buy('coins_50');
    await flush();
    onUpdated(purchase('coins_50', { purchaseState: 'pending' }));
    await expect(result).resolves.toEqual({ kind: 'pending' });
    expect(mocked.verify).not.toHaveBeenCalled();
  });

  it('a server rejection is a failure with its message', async () => {
    mocked.verify.mockResolvedValue({
      kind: 'rejected',
      status: 409,
      message: 'Purchase was refunded',
    });
    const result = service.buy('diamonds_5');
    await flush();
    onUpdated(purchase('diamonds_5'));
    await expect(result).resolves.toEqual({ kind: 'failed', message: 'Purchase was refunded' });
  });

  it('a network failure says the payment is safe', async () => {
    mocked.verify.mockRejectedValue(new Error('Network Error'));
    const result = service.buy('diamonds_5');
    await flush();
    onUpdated(purchase('diamonds_5'));
    const outcome = await result;
    expect(outcome.kind).toBe('failed');
    expect(outcome.kind === 'failed' && outcome.message).toMatch(/payment is safe/);
  });

  it('already-owned credits the earlier unfinished purchase', async () => {
    mocked.getAvailablePurchases.mockResolvedValue([purchase('diamonds_5')]);
    const result = service.buy('diamonds_5');
    await flush();
    onError({ code: 'already-owned', message: 'owned' });
    await expect(result).resolves.toEqual({ kind: 'recovered' });
    expect(mocked.verify).toHaveBeenCalledWith('diamonds_5', 'tok-diamonds_5');
  });

  it('a rejected requestPurchase call settles as a failure', async () => {
    mocked.requestPurchase.mockRejectedValue({ code: 'unknown', message: 'Billing unavailable' });
    await expect(service.buy('diamonds_5')).resolves.toEqual({
      kind: 'failed',
      message: 'Billing unavailable',
    });
  });

  it('refuses a second purchase while one is in flight', async () => {
    const first = service.buy('diamonds_5');
    await flush();
    await expect(service.buy('coins_50')).resolves.toMatchObject({ kind: 'failed' });
    onError({ code: 'user-cancelled' });
    await first;
  });

  it('the same token reported twice is verified once', async () => {
    const result = service.buy('diamonds_5');
    await flush();
    onUpdated(purchase('diamonds_5'));
    onUpdated(purchase('diamonds_5'));
    await result;
    expect(mocked.verify).toHaveBeenCalledTimes(1);
  });

  it('needs a signed-in user', async () => {
    (store.getState as jest.Mock).mockImplementation(() => ({
      auth: { status: 'signedOut', userId: null },
      purchases,
    }));
    await expect(service.buy('diamonds_5')).resolves.toMatchObject({ kind: 'failed' });
    expect(mocked.requestPurchase).not.toHaveBeenCalled();
  });
});
