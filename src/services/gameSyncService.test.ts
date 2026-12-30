import * as authService from './authService';
import { whenChatSynced } from './chatService';
import { syncGameTimeDelta } from './timeSyncService';
import {
  ensureGameDataFresh,
  ensureProfileDataFresh,
  gameScreenFocused,
  handleForeground,
  profileScreenFocused,
  refreshForJewelStore,
  resetGameSyncForTests,
} from './gameSyncService';

jest.mock('./authService', () => ({
  flushPickedJewels: jest.fn(() => Promise.resolve()),
  refreshGameState: jest.fn(() => Promise.resolve()),
  refreshTasks: jest.fn(() => Promise.resolve()),
  checkForExplodedBombs: jest.fn(() => Promise.resolve()),
  refreshFactories: jest.fn(() => Promise.resolve()),
  refreshUserFactory: jest.fn(() => Promise.resolve()),
  refreshUserProfile: jest.fn(() => Promise.resolve()),
  refreshAchievements: jest.fn(() => Promise.resolve()),
  refreshUserAchievements: jest.fn(() => Promise.resolve()),
}));
jest.mock('./chatService', () => ({ whenChatSynced: jest.fn(() => Promise.resolve()) }));
jest.mock('./timeSyncService', () => ({ syncGameTimeDelta: jest.fn(() => Promise.resolve()) }));

let mockUserId: string | null = '42';
jest.mock('../store', () => ({
  store: { getState: () => ({ auth: { userId: mockUserId } }) },
}));

const auth = authService as jest.Mocked<typeof authService>;
const flush = () => new Promise<void>((resolve) => setImmediate(() => resolve()));

beforeEach(() => {
  jest.clearAllMocks();
  resetGameSyncForTests();
  mockUserId = '42';
});

describe('gameSyncService', () => {
  it('loads all game data once per stale period, chaining the bomb check after tasks', async () => {
    await ensureGameDataFresh();
    expect(auth.flushPickedJewels).toHaveBeenCalledTimes(1);
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    expect(syncGameTimeDelta).toHaveBeenCalledTimes(1);
    expect(auth.refreshTasks).toHaveBeenCalledTimes(1);
    expect(auth.checkForExplodedBombs).toHaveBeenCalledTimes(1);
    expect(auth.refreshFactories).toHaveBeenCalledTimes(1);
    expect(auth.refreshUserFactory).toHaveBeenCalledTimes(1);

    await ensureGameDataFresh();
    expect(auth.refreshTasks).toHaveBeenCalledTimes(1);
  });

  it('shares one in-flight load between concurrent callers', async () => {
    await Promise.all([ensureGameDataFresh(), ensureGameDataFresh(), refreshForJewelStore()]);
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
  });

  it('jewel store refreshes only jewels once the game data is fresh', async () => {
    await ensureGameDataFresh();
    jest.clearAllMocks();
    await refreshForJewelStore();
    expect(auth.flushPickedJewels).toHaveBeenCalledTimes(1);
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    expect(auth.refreshTasks).not.toHaveBeenCalled();
  });

  it('profile tab fetches the game state for its diamond and coin counts', async () => {
    const blur = profileScreenFocused();
    await flush();
    expect(auth.flushPickedJewels).toHaveBeenCalledTimes(1);
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    expect(auth.refreshUserProfile).toHaveBeenCalledTimes(1);
    blur();
  });

  it('on foreground with the profile tab open, fetches the game state once', async () => {
    const blur = profileScreenFocused();
    await flush();
    jest.clearAllMocks();
    handleForeground();
    await flush();
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    expect(auth.refreshUserAchievements).toHaveBeenCalledTimes(1);
    blur();
  });

  it('refetches for a different account', async () => {
    await ensureProfileDataFresh();
    mockUserId = '43';
    await ensureProfileDataFresh();
    expect(auth.refreshUserAchievements).toHaveBeenCalledTimes(2);
  });

  it('on foreground with no game screen open, waits for chat and fetches only the game state', async () => {
    await ensureGameDataFresh();
    jest.clearAllMocks();
    handleForeground();
    await flush();
    expect(whenChatSynced).toHaveBeenCalled();
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    expect(auth.refreshTasks).not.toHaveBeenCalled();
    // Stale again: the next game screen open reloads it all.
    await ensureGameDataFresh();
    expect(auth.refreshTasks).toHaveBeenCalledTimes(1);
  });

  it('on foreground with a game screen open, reloads it all after chat', async () => {
    const blur = gameScreenFocused();
    await flush();
    jest.clearAllMocks();
    handleForeground();
    await flush();
    expect(auth.refreshTasks).toHaveBeenCalledTimes(1);
    expect(auth.refreshGameState).toHaveBeenCalledTimes(1);
    blur();
  });
});
