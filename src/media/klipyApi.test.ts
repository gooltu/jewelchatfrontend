import {
  KlipyError,
  MAX_SEND_BYTES,
  clearKlipyCache,
  fetchGifs,
  fetchStickers,
  mapItem,
  type KlipyItem,
} from './klipyApi';

jest.mock('@config/env', () => ({ env: { klipyApiKey: 'test-key' } }));

const mockEnv = (jest.requireMock('@config/env') as { env: { klipyApiKey: string } }).env;

const v = (name: string, size?: number) => ({ url: `https://static.klipy.com/${name}`, width: 1, height: 1, size });

/** Shape and sizes copied from a live trending GIF (2026-12). */
const bigGif: KlipyItem = {
  id: 1,
  slug: 'big',
  file: {
    hd: { gif: v('hd.gif', 3_795_725), webp: v('hd.webp', 356_776) },
    md: { gif: v('md.gif', 2_052_207), webp: v('md.webp', 397_912) },
    sm: { gif: v('sm.gif', 422_185), webp: v('sm.webp', 103_830) },
    xs: { gif: v('xs.gif', 150_972), webp: v('xs.webp', 50_412) },
  },
};

const sticker: KlipyItem = {
  id: 2,
  file: {
    hd: { gif: v('st-hd.gif', 65_274), png: v('st-hd.png', 7_962) },
    md: { gif: v('st-md.gif', 65_274) },
    sm: { gif: v('st-sm.gif', 46_189), webp: v('st-sm.webp', 43_378) },
    xs: { gif: v('st-xs.gif', 16_088) },
  },
};

function okResponse(items: KlipyItem[]) {
  return {
    ok: true,
    status: 200,
    json: async () => ({ result: true, data: { data: items, current_page: 1, per_page: 30, has_next: false } }),
  };
}

const fetchMock = jest.fn();

beforeEach(() => {
  clearKlipyCache();
  fetchMock.mockReset();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  mockEnv.klipyApiKey = 'test-key';
});

describe('mapItem', () => {
  it('sends the largest .gif under the size cap, not a multi-MB hd.gif', () => {
    expect(mapItem(bigGif)).toEqual({
      id: 1,
      previewUri: 'https://static.klipy.com/sm.webp',
      fullUri: 'https://static.klipy.com/sm.gif',
    });
  });

  it('keeps a sticker’s hd art when it is small', () => {
    expect(mapItem(sticker)?.fullUri).toBe('https://static.klipy.com/st-hd.gif');
  });

  it('uses md when it fits', () => {
    const item: KlipyItem = {
      id: 3,
      file: { hd: { gif: v('hd.gif', 5_000_000) }, md: { gif: v('md.gif', MAX_SEND_BYTES) }, sm: { gif: v('sm.gif', 10) } },
    };
    expect(mapItem(item)?.fullUri).toBe('https://static.klipy.com/md.gif');
  });

  it('falls back to the smallest .gif when every one is over the cap', () => {
    const item: KlipyItem = {
      id: 4,
      file: { hd: { gif: v('hd.gif', 9_000_000) }, sm: { gif: v('sm.gif', 2_000_000) } },
    };
    expect(mapItem(item)?.fullUri).toBe('https://static.klipy.com/sm.gif');
  });

  it('prefers sm.gif when sizes are missing', () => {
    const item: KlipyItem = { id: 5, file: { hd: { gif: v('hd.gif') }, sm: { gif: v('sm.gif') } } };
    expect(mapItem(item)?.fullUri).toBe('https://static.klipy.com/sm.gif');
  });

  it('returns null for an item with no usable file', () => {
    expect(mapItem({ id: 6 })).toBeNull();
    expect(mapItem({ id: 7, file: { hd: {} } })).toBeNull();
  });
});

describe('fetchGifs / fetchStickers', () => {
  it('requests trending for an empty query and search otherwise', async () => {
    fetchMock.mockResolvedValue(okResponse([bigGif]));
    await fetchGifs('');
    await fetchStickers('  cat ');
    expect(fetchMock.mock.calls[0][0]).toBe('https://api.klipy.com/api/v1/test-key/gifs/trending?per_page=30');
    expect(fetchMock.mock.calls[1][0]).toBe('https://api.klipy.com/api/v1/test-key/stickers/search?per_page=30&q=cat');
  });

  it('skips unusable items instead of failing the whole page', async () => {
    fetchMock.mockResolvedValue(okResponse([{ id: 9 }, sticker]));
    await expect(fetchStickers('')).resolves.toHaveLength(1);
  });

  it('reuses results instead of calling Klipy on every chat open', async () => {
    fetchMock.mockResolvedValue(okResponse([bigGif]));
    await fetchGifs('');
    await fetchGifs('');
    await fetchGifs('Cat');
    await fetchGifs('cat ');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares one request between concurrent callers', async () => {
    fetchMock.mockResolvedValue(okResponse([bigGif]));
    await Promise.all([fetchGifs(''), fetchGifs('')]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not cache failures', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, status: 500, json: async () => ({}) });
    await expect(fetchGifs('')).rejects.toBeInstanceOf(KlipyError);
    fetchMock.mockResolvedValueOnce(okResponse([bigGif]));
    await expect(fetchGifs('')).resolves.toHaveLength(1);
  });

  it('fails with a user-facing message and no request when the key is missing', async () => {
    mockEnv.klipyApiKey = '';
    await expect(fetchGifs('')).rejects.toMatchObject({
      reason: 'unconfigured',
      message: expect.not.stringContaining('EXPO_PUBLIC'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    [429, 'rate-limited'],
    [401, 'unconfigured'],
    [403, 'unconfigured'],
    [502, 'failed'],
  ])('maps HTTP %i to %s', async (status, reason) => {
    fetchMock.mockResolvedValue({ ok: false, status, json: async () => ({}) });
    await expect(fetchGifs('')).rejects.toMatchObject({ reason });
  });

  it('reports offline when fetch itself throws', async () => {
    fetchMock.mockRejectedValue(new TypeError('Network request failed'));
    await expect(fetchStickers('')).rejects.toMatchObject({ reason: 'offline' });
  });

  it('treats result:false as a failure', async () => {
    fetchMock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ result: false }) });
    await expect(fetchGifs('')).rejects.toMatchObject({ reason: 'failed' });
  });
});
