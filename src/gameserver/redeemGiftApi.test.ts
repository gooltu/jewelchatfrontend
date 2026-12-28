import { AxiosError, AxiosHeaders } from 'axios';
import { gameserverClient } from './client';
import { redeemGift } from './redeemGiftApi';

jest.mock('./client', () => ({ gameserverClient: { get: jest.fn(), post: jest.fn() } }));

const post = gameserverClient.post as jest.Mock;

function httpError(status: number, data: unknown) {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError('fail', 'ERR', config, null, {
    status,
    statusText: '',
    headers: {},
    config,
    data,
  });
}

describe('redeemGift', () => {
  it('sends the gift and request id and returns the balances', async () => {
    post.mockResolvedValue({
      data: { error: false, diamonds: 60, coins: 4, owned: 1, setOwnedCount: 2 },
    });
    expect(await redeemGift(7, 'abcdefgh12345678')).toEqual({
      ok: true,
      diamonds: 60,
      coins: 4,
      owned: 1,
      setOwnedCount: 2,
    });
    expect(post).toHaveBeenCalledWith('/gifts/redeem', {
      giftId: 7,
      requestId: 'abcdefgh12345678',
    });
  });

  it('turns a refusal into its code', async () => {
    post.mockRejectedValue(
      httpError(403, { error: true, code: 'level_too_low', message: 'Reach level 5' }),
    );
    expect(await redeemGift(7, 'r')).toEqual({
      ok: false,
      code: 'level_too_low',
      message: 'Reach level 5',
    });
    post.mockRejectedValue(httpError(409, { error: true, code: 'something_new' }));
    expect(await redeemGift(7, 'r')).toMatchObject({ ok: false, code: 'unknown' });
  });

  it('reports no answer as network', async () => {
    post.mockRejectedValue(new AxiosError('offline', 'ERR_NETWORK'));
    expect(await redeemGift(7, 'r')).toMatchObject({ ok: false, code: 'network' });
  });
});
