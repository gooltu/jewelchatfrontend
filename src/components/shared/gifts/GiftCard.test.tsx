import { render, screen, userEvent } from '@testing-library/react-native';
import { ThemeProvider } from '@nocturnalflow/design-system';
import { GiftCard } from './GiftCard';
import type { AiCreditGift, CurrencyGift, Gift, StoryCardGift } from '@app-types/gifts';

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));

const base = {
  name: '',
  priority: 0,
  minLevel: 0,
  requirements: [{ jeweltypeId: 3, count: 40 }],
  about: null,
  repeatable: true,
  available: true,
  inStock: true,
  quantityLeft: null,
  totalQuantity: null,
  weeklyCap: null,
  winsThisWeek: 0,
  wins: 0,
};

const closedModel: AiCreditGift = {
  ...base,
  id: 11,
  minLevel: 30,
  available: false,
  kind: 'ai_credit',
  reward: {
    modelId: 'claude',
    name: 'Claude',
    maker: 'Anthropic',
    modality: 'text',
    license: 'closed',
    amount: 20,
    unit: 'answers',
    monogram: 'C',
    validDays: 30,
    tags: [],
  },
};

async function renderCard(gift: Gift, onPress = jest.fn()) {
  await render(
    <ThemeProvider>
      <GiftCard gift={gift} width={160} onPress={onPress} />
    </ThemeProvider>,
  );
  return onPress;
}

describe('GiftCard', () => {
  it('shows a closed model with only its tag: no lock, level or price, even below its level', async () => {
    await renderCard(closedModel);
    expect(screen.getByText('Claude')).toBeTruthy();
    expect(screen.getByTestId('game.gift.11.amount')).toHaveTextContent('20');
    expect(screen.getByTestId('game.gift.11.unit')).toHaveTextContent('answers');
    expect(screen.getByTestId('game.gift.11.tag')).toBeTruthy();
    expect(screen.getByText('Closed')).toBeTruthy();
    expect(screen.queryByText(/level|lv|locked|₹|\$|coming soon/i)).toBeNull();
  });

  it.each([
    [{}, 'Unlimited'],
    [{ quantityLeft: 12, totalQuantity: 50 }, '12 left'],
    [{ quantityLeft: 0, totalQuantity: 50, inStock: false }, 'Sold out'],
  ])('shows the stock left (%o)', async (stock, label) => {
    await renderCard({ ...closedModel, ...stock });
    expect(screen.getByTestId('game.gift.11.quantity')).toHaveTextContent(label);
  });

  it('tags an open model', async () => {
    await renderCard({ ...closedModel, reward: { ...closedModel.reward, license: 'open' } });
    expect(screen.getByText('Open source')).toBeTruthy();
  });

  it('shows a story card with its set, rarity and how many are owned', async () => {
    const card: StoryCardGift = {
      ...base,
      id: 12,
      kind: 'story_card',
      owned: 2,
      setOwnedCount: 3,
      reward: {
        cardId: 'sita',
        name: 'Sita',
        nameDevanagari: 'सीता',
        setId: 'r',
        setName: 'Ramayana',
        setSize: 8,
        rarity: 'epic',
      },
    };
    await renderCard(card);
    expect(screen.getByText('सीता')).toBeTruthy();
    expect(screen.getByTestId('game.gift.12.set')).toHaveTextContent('RAMAYANA');
    expect(screen.getByTestId('game.gift.12.rarity')).toHaveTextContent('Epic');
    expect(screen.getByTestId('game.gift.12.owned')).toHaveTextContent('You own 2');
  });

  it('splits an audio amount into the number and its words', async () => {
    await renderCard({
      ...closedModel,
      reward: {
        ...closedModel.reward,
        modality: 'audio',
        amount: 30,
        unit: 'minutes',
        unitDetail: 'of speech to text',
      },
    });
    expect(screen.getByTestId('game.gift.11.amount')).toHaveTextContent('30');
    expect(screen.getByTestId('game.gift.11.unit')).toHaveTextContent('minutes of speech to text');
  });

  it('opens on press', async () => {
    const pack: CurrencyGift = {
      ...base,
      id: 13,
      kind: 'currency',
      reward: { currency: 'diamond', amount: 50 },
    };
    const onPress = await renderCard(pack);
    expect(screen.getByText('50 diamonds')).toBeTruthy();
    await userEvent.setup().press(screen.getByTestId('game.gift.13'));
    expect(onPress).toHaveBeenCalled();
  });
});
