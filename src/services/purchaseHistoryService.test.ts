import { gameserverClient } from '../gameserver/client';
import {
  appendPage,
  describeGrant,
  fetchPurchaseHistoryPage,
  grantKind,
  type PurchaseHistoryEntry,
} from './purchaseHistoryService';

jest.mock('../gameserver/client', () => ({ gameserverClient: { get: jest.fn() } }));

const get = gameserverClient.get as jest.Mock;

function entry(id: number, overrides: Partial<PurchaseHistoryEntry> = {}): PurchaseHistoryEntry {
  return {
    id,
    productId: 'coins_50',
    orderId: `GPA.${id}`,
    quantity: 1,
    grant: { coins: 50 },
    status: 'credited',
    isTest: false,
    purchaseTime: '2026-12-20T10:00:00.000Z',
    revokedAt: null,
    ...overrides,
  };
}

beforeEach(() => get.mockReset());

describe('fetchPurchaseHistoryPage', () => {
  test('fetches the first page without a cursor', async () => {
    get.mockResolvedValue({ data: { error: false, purchases: [entry(2)], hasMore: true } });
    await expect(fetchPurchaseHistoryPage()).resolves.toEqual({
      purchases: [entry(2)],
      hasMore: true,
    });
    expect(get).toHaveBeenCalledWith('/iap/purchases', { params: undefined });
  });

  test('passes the last id as the before cursor', async () => {
    get.mockResolvedValue({ data: { error: false, purchases: [] } });
    await expect(fetchPurchaseHistoryPage(7)).resolves.toEqual({ purchases: [], hasMore: false });
    expect(get).toHaveBeenCalledWith('/iap/purchases', { params: { before: 7 } });
  });

  test('throws on an error response', async () => {
    get.mockResolvedValue({ data: { error: true, message: 'nope' } });
    await expect(fetchPurchaseHistoryPage()).rejects.toThrow('nope');
  });
});

describe('describeGrant / grantKind', () => {
  test('names the amounts', () => {
    expect(describeGrant({ diamonds: 1 })).toBe('1 diamond');
    expect(describeGrant({ diamonds: 10 })).toBe('10 diamonds');
    expect(describeGrant({ coins: 500 })).toBe('500 coins');
    expect(describeGrant({ diamonds: 5, coins: 50 })).toBe('5 diamonds + 50 coins');
    expect(describeGrant({})).toBe('Purchase');
  });

  test('picks the icon', () => {
    expect(grantKind({ diamonds: 5 })).toBe('diamond');
    expect(grantKind({ coins: 50 })).toBe('coin');
  });
});

test('appendPage drops ids already shown', () => {
  expect(appendPage([entry(3), entry(2)], [entry(2), entry(1)]).map((p) => p.id)).toEqual([
    3, 2, 1,
  ]);
});
