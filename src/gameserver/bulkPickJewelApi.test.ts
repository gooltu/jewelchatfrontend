import { AxiosError, AxiosHeaders } from 'axios';
import { bulkPickJewel } from './bulkPickJewelApi';
import { gameserverClient } from './client';

jest.mock('./client', () => ({ gameserverClient: { post: jest.fn() } }));

const post = gameserverClient.post as jest.Mock;
const picks = [{ type: 3, code: 'c' }];

/** An axios error as the client rejects it: with a response, or without one. */
function httpError(status?: number): AxiosError {
  const config = { headers: new AxiosHeaders() };
  return new AxiosError(
    'failed',
    status ? 'ERR_BAD_RESPONSE' : 'ERR_NETWORK',
    config,
    undefined,
    status
      ? {
          status,
          statusText: '',
          headers: {},
          config,
          data: { error: true, message: 'jwt audience invalid' },
        }
      : undefined,
  );
}

beforeEach(() => post.mockReset());

describe('bulkPickJewel', () => {
  it('is credited when the server answers error:false', async () => {
    post.mockResolvedValue({ data: { error: false } });
    await expect(bulkPickJewel(picks)).resolves.toBe('credited');
  });

  it('is refused when the server answers error:true', async () => {
    post.mockResolvedValue({ data: { error: true } });
    await expect(bulkPickJewel(picks)).resolves.toBe('refused');
  });

  it('is refused on an HTTP 500 (a code the server cannot verify)', async () => {
    post.mockRejectedValue(httpError(500));
    await expect(bulkPickJewel(picks)).resolves.toBe('refused');
  });

  it.each([401, 502, 503, 504])(
    'throws on HTTP %i, which is not a verdict on the picks',
    async (status) => {
      post.mockRejectedValue(httpError(status));
      await expect(bulkPickJewel(picks)).rejects.toBeInstanceOf(AxiosError);
    },
  );

  it('throws when no response came back', async () => {
    post.mockRejectedValue(httpError());
    await expect(bulkPickJewel(picks)).rejects.toBeInstanceOf(AxiosError);
  });
});
