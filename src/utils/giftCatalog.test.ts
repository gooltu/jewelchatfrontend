import {
  aiGiftsFor,
  digitalGifts,
  formatAiAmount,
  formatGiftAmount,
  giftReadiness,
  newRedeemRequestId,
  winLabel,
} from './giftCatalog';
import type { AiCreditGift, CurrencyGift, Gift, StoryCardGift } from '../types/gifts';

const base = {
  name: '',
  priority: 0,
  minLevel: 0,
  requirements: [],
  about: null,
  repeatable: true,
  available: true,
  inStock: true,
  weeklyCap: null,
  winsThisWeek: 0,
  wins: 0,
};

function ai(
  id: number,
  over: Partial<AiCreditGift['reward']> = {},
  gift: Partial<Gift> = {},
): AiCreditGift {
  return {
    ...base,
    ...gift,
    id,
    kind: 'ai_credit',
    reward: {
      modelId: 'llama',
      name: 'Llama',
      maker: 'Meta',
      modality: 'text',
      license: 'open',
      amount: 100,
      unit: 'answers',
      monogram: 'L',
      validDays: 30,
      tags: [],
      ...over,
    },
  } as AiCreditGift;
}

function card(id: number, priority = 0): StoryCardGift {
  return {
    ...base,
    id,
    priority,
    kind: 'story_card',
    owned: 0,
    setOwnedCount: 0,
    reward: {
      cardId: `c${id}`,
      name: `Card ${id}`,
      setId: 's',
      setName: 'Set',
      setSize: 8,
      rarity: 'rare',
    },
  };
}

function pack(id: number, currency: 'diamond' | 'coin', amount = 50, priority = 0): CurrencyGift {
  return { ...base, id, priority, kind: 'currency', reward: { currency, amount } };
}

describe('formatAiAmount', () => {
  it('counts what you get, per unit', () => {
    expect(formatAiAmount(100, 'answers')).toBe('100 answers');
    expect(formatAiAmount(20, 'images')).toBe('20 images');
    expect(formatAiAmount(3, 'videos')).toBe('3 videos');
    expect(formatAiAmount(30, 'minutes', 'of speech to text')).toBe('30 minutes of speech to text');
    expect(formatAiAmount(10, 'minutes', 'of Indian voices')).toBe('10 minutes of Indian voices');
  });

  it('is singular for 1, and can name the model', () => {
    expect(formatAiAmount(1, 'answers')).toBe('1 answer');
    expect(formatAiAmount(1, 'minutes', 'of voice')).toBe('1 minute of voice');
    expect(formatAiAmount(1000, 'answers', undefined, 'Llama')).toBe('1,000 Llama answers');
  });

  it('never says replies, credits, clips or min', () => {
    const units = ['answers', 'images', 'videos', 'minutes'] as const;
    for (const unit of units) {
      for (const n of [1, 2, 100]) {
        expect(formatAiAmount(n, unit)).not.toMatch(/repl|credit|clip|\bmin\b/i);
      }
    }
  });
});

describe('gift labels', () => {
  it('formats each kind', () => {
    expect(formatGiftAmount(ai(1))).toBe('100 answers');
    expect(formatGiftAmount(pack(2, 'diamond', 1))).toBe('1 diamond');
    expect(formatGiftAmount(pack(3, 'coin', 500))).toBe('500 coins');
    expect(formatGiftAmount(card(4))).toBe('Card 4');
    expect(winLabel(ai(1))).toBe('Win 100 answers');
    expect(winLabel(pack(2, 'diamond'))).toBe('Win 50 diamonds');
    expect(winLabel(card(4))).toBe('Win this card');
  });
});

describe('aiGiftsFor', () => {
  it('filters by modality, open models first, then by priority', () => {
    const gifts: Gift[] = [
      ai(1, { license: 'closed' }, { priority: 0 }),
      ai(2, {}, { priority: 5 }),
      ai(3, { modality: 'image', unit: 'images' }),
      ai(4, {}, { priority: 1 }),
      pack(5, 'diamond'),
    ];
    expect(aiGiftsFor(gifts, 'text').map((g) => g.id)).toEqual([4, 2, 1]);
    expect(aiGiftsFor(gifts, 'image').map((g) => g.id)).toEqual([3]);
    expect(aiGiftsFor(gifts, 'audio')).toEqual([]);
  });
});

describe('digitalGifts', () => {
  it('lists story cards, then diamond packs, then coin packs', () => {
    const gifts: Gift[] = [
      pack(1, 'coin'),
      pack(2, 'diamond', 5, 2),
      card(3, 1),
      ai(4),
      pack(5, 'diamond', 5, 1),
      card(6, 0),
    ];
    expect(digitalGifts(gifts).map((g) => g.id)).toEqual([6, 3, 5, 2, 1]);
  });
});

describe('giftReadiness', () => {
  const gift = ai(
    1,
    {},
    {
      minLevel: 4,
      requirements: [
        { jeweltypeId: 3, count: 5 },
        { jeweltypeId: 0, count: 2 },
      ],
    },
  );

  it('is ready with the level and every jewel', () => {
    const r = giftReadiness(gift, 4, [
      { jeweltype_id: 3, count: 5 },
      { jeweltype_id: 0, count: 9 },
    ]);
    expect(r).toMatchObject({ levelMet: true, allJewelsMet: true, cta: 'win' });
    expect(r.rows).toEqual([
      { jeweltypeId: 3, required: 5, owned: 5, met: true },
      { jeweltypeId: 0, required: 2, owned: 9, met: true },
    ]);
  });

  it('asks for the level before the jewels', () => {
    expect(giftReadiness(gift, 3, []).cta).toBe('level');
    expect(giftReadiness(gift, 4, [{ jeweltype_id: 3, count: 1 }]).cta).toBe('collect');
  });

  it('reports coming soon, sold out, already won and the weekly limit first', () => {
    const jewels = [
      { jeweltype_id: 3, count: 5 },
      { jeweltype_id: 0, count: 2 },
    ];
    expect(giftReadiness({ ...gift, available: false }, 9, jewels).cta).toBe('soon');
    expect(giftReadiness({ ...gift, inStock: false }, 9, jewels).cta).toBe('unavailable');
    expect(giftReadiness({ ...gift, repeatable: false, wins: 1 }, 9, jewels).cta).toBe('won');
    expect(giftReadiness({ ...gift, weeklyCap: 2, winsThisWeek: 2 }, 9, jewels).cta).toBe('limit');
  });
});

it('makes 24-character request ids the server accepts', () => {
  const id = newRedeemRequestId();
  expect(id).toMatch(/^[A-Za-z0-9]{24}$/);
  expect(newRedeemRequestId()).not.toBe(id);
});
