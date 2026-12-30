import reducer, {
  giftCatalogFailed,
  giftCatalogLoading,
  giftCatalogReceived,
  giftModalitySelected,
  giftTabSelected,
  giftWon,
} from './giftCatalogSlice';
import type { Gift, StoryCardGift } from '@app-types/gifts';

function card(id: number, setId = 's'): StoryCardGift {
  return {
    id,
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
    kind: 'story_card',
    owned: 0,
    setOwnedCount: 0,
    reward: { cardId: `c${id}`, name: 'x', setId, setName: 'Set', setSize: 8, rarity: 'common' },
  };
}

describe('giftCatalogSlice', () => {
  it('loads, keeps the last list on a failure, and remembers the tab and chip', () => {
    let state = reducer(undefined, giftCatalogLoading());
    expect(state).toMatchObject({
      gifts: null,
      status: 'loading',
      selectedTab: 'ai',
      selectedModality: 'text',
    });
    state = reducer(state, giftCatalogReceived([card(1)]));
    state = reducer(state, giftCatalogFailed());
    expect(state.status).toBe('failed');
    expect(state.gifts).toHaveLength(1);
    state = reducer(state, giftTabSelected('digital'));
    state = reducer(state, giftModalitySelected('video'));
    expect(state).toMatchObject({ selectedTab: 'digital', selectedModality: 'video' });
  });

  it('counts a win and updates a story card set on every card of that set', () => {
    const gifts: Gift[] = [card(1), card(2), card(3, 'other')];
    let state = reducer(undefined, giftCatalogReceived(gifts));
    state = reducer(state, giftWon({ giftId: 1, owned: 1, setOwnedCount: 2 }));
    const [a, b, c] = state.gifts as StoryCardGift[];
    expect(a).toMatchObject({ wins: 1, winsThisWeek: 1, owned: 1, setOwnedCount: 2 });
    expect(b).toMatchObject({ wins: 0, owned: 0, setOwnedCount: 2 });
    expect(c.setOwnedCount).toBe(0);
  });
});
