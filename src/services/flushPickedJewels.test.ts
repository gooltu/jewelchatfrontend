import { bulkPickJewel } from '../gameserver/bulkPickJewelApi';
import { getGameState } from '../gameserver/gameStateApi';
import { store } from '../store';
import gameReducer from '../store/slices/gameSlice';
import { flushPickedJewels } from './authService';
import { jwt } from '../utils/jewelCode.testHelpers';

jest.mock('./chatService', () => ({}));
jest.mock('../config/env', () => ({}));
jest.mock('./timeSyncService', () => ({
  getGameServerTimeDelta: jest.fn(() => 0),
  parseServerTimestamp: jest.fn(),
}));
jest.mock('expo-secure-store', () => ({}));
jest.mock('../gameserver/client', () => ({
  gameserverClient: { get: jest.fn(), post: jest.fn() },
  setAuthTokenProvider: jest.fn(),
  setUnauthorizedHandler: jest.fn(),
  setRefreshHandler: jest.fn(),
}));
jest.mock('../gameserver/bulkPickJewelApi', () => ({ bulkPickJewel: jest.fn() }));
jest.mock('../gameserver/gameStateApi', () => ({ getGameState: jest.fn() }));
jest.mock('../store', () => ({
  store: { getState: jest.fn(), dispatch: jest.fn() },
}));

const mockedBulkPick = bulkPickJewel as jest.MockedFunction<typeof bulkPickJewel>;

/** Current-style codes (accepted) and a pre-audience one (refused by the server). */
const A = jwt({ aud: 'jewel-code', n: 'a' });
const B = jwt({ aud: 'jewel-code', n: 'b' });
const STALE = jwt({ n: 'old' });

let game: ReturnType<typeof gameReducer>;
const pick = (code: string) => {
  game = gameReducer(game, { type: 'game/jewelPicked', payload: { type: 3, code } });
};

beforeEach(() => {
  jest.clearAllMocks();
  game = gameReducer(undefined, { type: '@@INIT' });
  (getGameState as jest.Mock).mockResolvedValue(null);
  (store.getState as jest.Mock).mockImplementation(() => ({ game, auth: { status: 'signedIn' } }));
  (store.dispatch as jest.Mock).mockImplementation((action) => {
    if (typeof action === 'object' && String(action.type).startsWith('game/')) {
      game = gameReducer(game, action);
    }
    return action;
  });
});

describe('authService.flushPickedJewels', () => {
  it('sends the queue once when several triggers fire together (e2e M03 double credit)', async () => {
    let resolve!: (ok: boolean) => void;
    mockedBulkPick.mockReturnValue(new Promise((r) => (resolve = r)));
    pick(A);

    const first = flushPickedJewels();
    const second = flushPickedJewels();
    resolve(true);
    await Promise.all([first, second]);

    expect(mockedBulkPick).toHaveBeenCalledTimes(1);
    expect(game.pickedJewels).toEqual([]);
  });

  it('keeps a jewel picked while the request was in flight', async () => {
    let resolve!: (ok: boolean) => void;
    mockedBulkPick.mockReturnValue(new Promise((r) => (resolve = r)));
    pick(A);

    const flushing = flushPickedJewels();
    pick(B);
    resolve(true);
    await flushing;

    expect(mockedBulkPick).toHaveBeenCalledWith([{ type: 3, code: A }]);
    expect(game.pickedJewels).toEqual([{ type: 3, code: B }]);
  });

  it('keeps the queue when the server refuses it, and can flush again afterwards', async () => {
    mockedBulkPick.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    pick(A);

    await flushPickedJewels();
    expect(game.pickedJewels).toHaveLength(1);

    await flushPickedJewels();
    expect(mockedBulkPick).toHaveBeenCalledTimes(2);
    expect(game.pickedJewels).toEqual([]);
  });

  it('sends only jewel-code picks and clears the stale ones with them', async () => {
    mockedBulkPick.mockResolvedValue(true);
    pick(STALE);
    pick(A);
    pick('not-a-jwt');
    pick(B);

    await flushPickedJewels();

    expect(mockedBulkPick).toHaveBeenCalledWith([
      { type: 3, code: A },
      { type: 3, code: B },
    ]);
    expect(game.pickedJewels).toEqual([]);
  });

  it('keeps a valid pick made during the request after dropping stale ones', async () => {
    let resolve!: (ok: boolean) => void;
    mockedBulkPick.mockReturnValue(new Promise((r) => (resolve = r)));
    pick(STALE);
    pick(A);

    const flushing = flushPickedJewels();
    pick(B);
    resolve(true);
    await flushing;

    expect(mockedBulkPick).toHaveBeenCalledWith([{ type: 3, code: A }]);
    expect(game.pickedJewels).toEqual([{ type: 3, code: B }]);
  });

  it('sends nothing and empties the queue when every pick is stale', async () => {
    pick(STALE);
    pick(jwt({ aud: 'access' }));

    await flushPickedJewels();

    expect(mockedBulkPick).not.toHaveBeenCalled();
    expect(game.pickedJewels).toEqual([]);
  });
});
