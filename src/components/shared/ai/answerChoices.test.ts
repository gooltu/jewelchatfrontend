// The model maths behind the out-of-answers card and the wallet list.
import { alternativeChoice } from './OutOfAnswersCard';
import { walletRows } from '@components/screens/ai/AiWalletScreen';
import type { AiModel, AiWallet } from '@app-types/ai';

jest.mock('@services/gameService', () => ({ showAiGifts: jest.fn() }));

/* eslint-disable @typescript-eslint/no-require-imports */
jest.mock('react-native-worklets', () => require('react-native-worklets/src/mock'));
jest.mock('react-native-reanimated', () => require('react-native-reanimated/mock'));
jest.mock('@hooks/useJewelAi', () => ({}));
jest.mock('@store/index', () => ({ store: { getState: () => ({ ai: { models: [] }, auth: {} }), dispatch: jest.fn() } }));
jest.mock('@gameserver/client', () => ({ gameserverClient: {} }));
jest.mock('@gameserver/aiStream', () => ({}));
jest.mock('@database/aiThreadRepository', () => ({}));
jest.mock('@database/messageRepository', () => ({}));
jest.mock('@services/identityService', () => ({}));
jest.mock('@services/chatService', () => ({}));

const MODELS: AiModel[] = [
  { key: 'llama', name: 'Llama', maker: 'Meta', kind: 'chat', tier: 'fast', unit: 'answer', available: true },
  { key: 'deepseek', name: 'DeepSeek', maker: 'DeepSeek', kind: 'chat', tier: 'fast', unit: 'answer', available: true },
  { key: 'claude', name: 'Claude', maker: 'Anthropic', kind: 'chat', tier: 'smart', unit: 'answer', available: true },
];

function wallet(units: Record<string, number>, autoOrder = ['deepseek', 'llama']): AiWallet {
  return {
    autoOrder,
    models: Object.entries(units).map(([key, n]) => ({
      key,
      unit: 'answer',
      units: n,
      heldUnits: 0,
      lots: n ? [{ units: n, expiresAt: '2027-01-30T00:00:00Z' }] : [],
    })),
  };
}

describe('alternativeChoice', () => {
  it('a used-up picked model falls back to Auto when Fast answers remain', () => {
    expect(alternativeChoice('llama', wallet({ llama: 0, deepseek: 3 }), MODELS)).toEqual({ choice: 'auto', modelKey: 'deepseek' });
  });

  it('Auto with no Fast answers offers a Smart model you have, only as a pick', () => {
    expect(alternativeChoice('auto', wallet({ llama: 0, deepseek: 0, claude: 2 }), MODELS, ['claude'])).toEqual({
      choice: 'claude',
      modelKey: 'claude',
    });
  });

  it('nothing to offer when every balance is empty', () => {
    expect(alternativeChoice('auto', wallet({ llama: 0, deepseek: 0 }), MODELS)).toBeNull();
  });
});

describe('walletRows', () => {
  it('lists Fast in Auto spend order, then Smart, without empty models', () => {
    const rows = walletRows(wallet({ llama: 5, deepseek: 2, claude: 1, other: 0 }).models, ['deepseek', 'llama'], MODELS);
    expect(rows.map((r) => [r.key, r.tier, r.order])).toEqual([
      ['deepseek', 'Fast', 1],
      ['llama', 'Fast', 2],
      ['claude', 'Smart', null],
    ]);
  });
});
