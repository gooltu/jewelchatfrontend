import { getGiftCatalog } from '../gameserver/giftCatalogApi';
import { redeemGift as redeemGiftApi } from '../gameserver/redeemGiftApi';
import { store } from '../store';
import { refreshGameState } from './authService';
import { refreshAiWallet } from './aiService';
import * as gameService from './gameService';
import type { CurrencyGift, Gift } from '@app-types/gifts';

jest.mock('../gameserver/giftCatalogApi', () => ({ getGiftCatalog: jest.fn() }));
jest.mock('../gameserver/redeemGiftApi', () => ({ redeemGift: jest.fn() }));
jest.mock('./authService', () => ({ refreshGameState: jest.fn() }));
jest.mock('./aiService', () => ({ refreshAiWallet: jest.fn() }));
jest.mock('../store', () => ({ store: { getState: jest.fn(), dispatch: jest.fn() } }));

const getState = store.getState as jest.Mock;
const dispatch = store.dispatch as jest.Mock;
const catalog = getGiftCatalog as jest.Mock;
const redeem = redeemGiftApi as jest.Mock;

const pack: CurrencyGift = {
  id: 7,
  name: '',
  priority: 0,
  minLevel: 0,
  requirements: [],
  about: null,
  repeatable: true,
  available: true,
  inStock: true,
  quantityLeft: null,
  totalQuantity: null,
  weeklyCap: null,
  winsThisWeek: 0,
  wins: 0,
  kind: 'currency',
  reward: { currency: 'diamond', amount: 50 },
};

const actions = () => dispatch.mock.calls.map(([a]) => a.type as string);

beforeEach(() => {
  jest.clearAllMocks();
  getState.mockReturnValue({ auth: { status: 'signedIn' } });
  catalog.mockResolvedValue([]);
});

describe('refreshGiftCatalog', () => {
  it('stores the catalog', async () => {
    catalog.mockResolvedValue([pack]);
    await gameService.refreshGiftCatalog();
    expect(dispatch).toHaveBeenCalledWith({
      type: 'giftCatalog/giftCatalogReceived',
      payload: [pack],
    });
  });

  it('shares one fetch and skips when signed out', async () => {
    await Promise.all([gameService.refreshGiftCatalog(), gameService.refreshGiftCatalog()]);
    expect(catalog).toHaveBeenCalledTimes(1);
    getState.mockReturnValue({ auth: { status: 'signedOut' } });
    await gameService.refreshGiftCatalog();
    expect(catalog).toHaveBeenCalledTimes(1);
  });

  it('marks a failure without dropping the list', async () => {
    catalog.mockRejectedValue(new Error('offline'));
    await gameService.refreshGiftCatalog();
    expect(actions()).toEqual(['giftCatalog/giftCatalogLoading', 'giftCatalog/giftCatalogFailed']);
  });
});

describe('redeemGift', () => {
  it('records the win and refreshes the game state and catalog', async () => {
    redeem.mockResolvedValue({ ok: true, diamonds: 60, coins: 0 });
    expect(await gameService.redeemGift(pack)).toMatchObject({ ok: true });
    expect(actions()).toContain('giftCatalog/giftWon');
    expect(refreshGameState).toHaveBeenCalled();
    expect(catalog).toHaveBeenCalled();
    expect(refreshAiWallet).not.toHaveBeenCalled();
  });

  it('refreshes the AI wallet after an AI gift', async () => {
    redeem.mockResolvedValue({ ok: true, diamonds: 0, coins: 0 });
    await gameService.redeemGift({ ...pack, kind: 'ai_credit' } as unknown as Gift);
    expect(refreshAiWallet).toHaveBeenCalled();
  });

  it('retries a lost response once with the same request id', async () => {
    redeem
      .mockResolvedValueOnce({ ok: false, code: 'network', message: '' })
      .mockResolvedValueOnce({ ok: true, diamonds: 60, coins: 0 });
    expect(await gameService.redeemGift(pack)).toMatchObject({ ok: true });
    expect(redeem).toHaveBeenCalledTimes(2);
    expect(redeem.mock.calls[0][1]).toBe(redeem.mock.calls[1][1]);
  });

  it('maps a refusal to a message and refreshes the catalog', async () => {
    redeem.mockResolvedValue({ ok: false, code: 'missing_jewels', message: '' });
    const result = await gameService.redeemGift(pack);
    expect(result.ok).toBe(false);
    if (!result.ok) expect(gameService.redeemErrorMessage(result)).toMatch(/jewels/);
    expect(refreshGameState).not.toHaveBeenCalled();
    expect(catalog).toHaveBeenCalled();
  });

  it('turns an unexpected error into unknown', async () => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    redeem.mockRejectedValue(new Error('boom'));
    expect(await gameService.redeemGift(pack)).toMatchObject({ ok: false, code: 'unknown' });
  });
});

it('showAiGifts selects the AI tab', () => {
  gameService.showAiGifts('image');
  expect(dispatch.mock.calls.map(([a]) => a)).toEqual([
    { type: 'giftCatalog/giftTabSelected', payload: 'ai' },
    { type: 'giftCatalog/giftModalitySelected', payload: 'image' },
  ]);
});
