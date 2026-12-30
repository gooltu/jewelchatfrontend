import { gameserverClient } from './client';
import { getGiftCatalog, parseGift } from './giftCatalogApi';

jest.mock('./client', () => ({ gameserverClient: { get: jest.fn(), post: jest.fn() } }));

const row = {
  id: 7,
  kind: 'ai_credit',
  name: 'Llama',
  priority: 2,
  minLevel: 3,
  requirements: [{ jeweltypeId: 3, count: 5 }],
  about: 'Fast open model',
  repeatable: true,
  available: false,
  inStock: true,
  quantityLeft: null,
  totalQuantity: null,
  weeklyCap: null,
  winsThisWeek: 0,
  wins: 0,
  reward: {
    modelId: 'llama',
    name: 'Llama 3.3',
    maker: 'Meta',
    modality: 'text',
    license: 'open',
    amount: 100,
    unit: 'answers',
    monogram: 'L',
    validDays: 30,
    tags: ['Fast'],
  },
};

describe('parseGift', () => {
  it('parses an AI gift', () => {
    expect(parseGift(row)).toMatchObject({
      id: 7,
      kind: 'ai_credit',
      minLevel: 3,
      available: false,
      requirements: [{ jeweltypeId: 3, count: 5 }],
      reward: { modelId: 'llama', unit: 'answers', tags: ['Fast'] },
    });
  });

  it('reads the stock, null when unlimited or malformed', () => {
    expect(parseGift(row)).toMatchObject({ quantityLeft: null, totalQuantity: null });
    expect(parseGift({ ...row, quantityLeft: 4, totalQuantity: 5 })).toMatchObject({
      quantityLeft: 4,
      totalQuantity: 5,
    });
    expect(parseGift({ ...row, quantityLeft: -1, totalQuantity: '5' })).toMatchObject({
      quantityLeft: null,
      totalQuantity: null,
    });
  });

  it('takes the unit from the modality, never from the server text', () => {
    const audio = parseGift({
      ...row,
      reward: { ...row.reward, modality: 'audio', unit: 'credits' },
    });
    expect(audio?.kind === 'ai_credit' && audio.reward.unit).toBe('minutes');
  });

  it('counts a music gift in songs, and songs only for audio', () => {
    const song = parseGift({ ...row, reward: { ...row.reward, modality: 'audio', unit: 'songs' } });
    expect(song?.kind === 'ai_credit' && song.reward.unit).toBe('songs');
    const text = parseGift({ ...row, reward: { ...row.reward, modality: 'text', unit: 'songs' } });
    expect(text?.kind === 'ai_credit' && text.reward.unit).toBe('answers');
  });

  it('parses story cards with progress and currency packs', () => {
    const card = parseGift({
      ...row,
      kind: 'story_card',
      owned: 2,
      setOwnedCount: 3,
      reward: {
        cardId: 'c',
        name: 'Sita',
        setId: 's',
        setName: 'Ramayana',
        setSize: 8,
        rarity: 'epic',
      },
    });
    expect(card).toMatchObject({ kind: 'story_card', owned: 2, setOwnedCount: 3 });
    expect(
      parseGift({ ...row, kind: 'currency', reward: { currency: 'coin', amount: 50 } }),
    ).toMatchObject({
      kind: 'currency',
      reward: { currency: 'coin', amount: 50 },
    });
  });

  it("keeps a story card's art colors only when all three are #rrggbb", () => {
    const reward = {
      cardId: 'c',
      name: 'Hanuman',
      setId: 's',
      setName: 'Ramayana',
      setSize: 8,
      rarity: 'legendary',
    };
    const artColors = { background: '#2b1d12', border: '#6e3900', ink: '#ffc69a' };
    expect(
      parseGift({ ...row, kind: 'story_card', reward: { ...reward, artColors } }),
    ).toMatchObject({
      reward: { artColors },
    });
    const bad = parseGift({
      ...row,
      kind: 'story_card',
      reward: { ...reward, artColors: { ...artColors, ink: 'red' } },
    });
    expect(bad).not.toBeNull();
    expect(bad && bad.kind === 'story_card' && bad.reward.artColors).toBeUndefined();
  });

  it('drops unknown kinds and malformed rows', () => {
    expect(parseGift({ ...row, kind: 'physical' })).toBeNull();
    expect(parseGift({ ...row, kind: 'nft' })).toBeNull();
    expect(parseGift({ ...row, reward: { ...row.reward, modality: 'smell' } })).toBeNull();
    expect(parseGift({ ...row, requirements: [{ jeweltypeId: '3', count: 5 }] })).toBeNull();
    expect(
      parseGift({ ...row, kind: 'currency', reward: { currency: 'gold', amount: 1 } }),
    ).toBeNull();
    expect(parseGift(null)).toBeNull();
  });
});

describe('getGiftCatalog', () => {
  it('keeps the gifts it understands', async () => {
    (gameserverClient.get as jest.Mock).mockResolvedValue({
      data: { error: false, gifts: [row, { ...row, id: 8, kind: 'hoverboard' }] },
    });
    expect((await getGiftCatalog())?.map((g) => g.id)).toEqual([7]);
    expect(gameserverClient.get).toHaveBeenCalledWith('/gifts/catalog');
  });

  it('returns null on an error response', async () => {
    (gameserverClient.get as jest.Mock).mockResolvedValue({ data: { error: true } });
    expect(await getGiftCatalog()).toBeNull();
  });
});
