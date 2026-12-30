import { store } from '../store';
import * as authService from './authService';
import { whenChatSynced } from './chatService';
import { syncGameTimeDelta } from './timeSyncService';

/**
 * Lazy loading of game-server data. Startup and foreground do chat work only
 * (plus one deferred /getGameState for the chat-list header, see
 * authService.scheduleChatHeaderRefresh); everything else here loads when a
 * screen that shows it is opened:
 * - Game tab, factory: gameScreenFocused; jewel store: refreshForJewelStore
 * - Profile tab: profileScreenFocused (also /getGameState: it shows the
 *   diamond and coin counts, which are 0 until a game state has arrived)
 *
 * Each set is stale at process start and again after every foreground
 * (handleForeground) or when a different account signs in, and is fetched
 * at most once per stale period. A failed
 * refresh is best-effort like before (authService's refresh functions swallow
 * errors), so it still clears the flag; the next foreground retries.
 */

let gameStale = true;
let profileStale = true;
let gameInFlight: Promise<void> | null = null;
let profileInFlight: Promise<void> | null = null;
/** Whose data the flags describe: a sign-out and new sign-in makes it all stale. */
let gameUserId: string | null = null;
let profileUserId: string | null = null;

function currentUserId(): string | null {
  return store.getState().auth.userId;
}

/** Focused screens showing game/profile data (focus effects don't re-fire on foreground). */
let focusedGameScreens = 0;
let focusedProfileScreens = 0;

/**
 * Call on every background→foreground transition, instead of refetching:
 * marks everything stale, then once the chat sync is done fetches what's on
 * screen. A focused game or profile screen gets its full refresh (both
 * include /getGameState); otherwise only /getGameState, for the chat-list header.
 */
export function handleForeground(): void {
  gameStale = true;
  profileStale = true;
  void whenChatSynced().then(() => {
    if (focusedGameScreens > 0) void ensureGameDataFresh();
    if (focusedProfileScreens > 0) void ensureProfileDataFresh();
    if (focusedGameScreens === 0 && focusedProfileScreens === 0) {
      void authService.refreshGameState();
    }
  });
}

/** From a game screen's focus effect (Game tab, factory); returns the blur cleanup. */
export function gameScreenFocused(): () => void {
  focusedGameScreens += 1;
  void ensureGameDataFresh();
  return () => {
    focusedGameScreens = Math.max(0, focusedGameScreens - 1);
  };
}

/** From the Profile tab's focus effect; returns the blur cleanup. */
export function profileScreenFocused(): () => void {
  focusedProfileScreens += 1;
  void ensureProfileDataFresh();
  return () => {
    focusedProfileScreens = Math.max(0, focusedProfileScreens - 1);
  };
}

/** Game tab, factory and jewel store: game state, tasks (+ overdue bombs), factories, game clock. */
export function ensureGameDataFresh(): Promise<void> {
  if (gameInFlight) return gameInFlight;
  if (!gameStale && gameUserId === currentUserId()) return Promise.resolve();
  gameStale = false;
  gameUserId = currentUserId();
  gameInFlight = Promise.all([
    // Picks queued in chat first, so the game state read after them counts them.
    authService.flushPickedJewels().then(() => authService.refreshGameState()),
    // The game clock before the bomb check, which compares deadlines against it.
    syncGameTimeDelta().then(() =>
      authService.refreshTasks().then(() => authService.checkForExplodedBombs()),
    ),
    authService.refreshFactories(),
    authService.refreshUserFactory(),
  ])
    .then(() => undefined)
    .finally(() => {
      gameInFlight = null;
    });
  return gameInFlight;
}

/**
 * Jewel store sheet: always shows the latest jewels (flush, then
 * /getGameState) on every open. When the game data is stale that's part of
 * ensureGameDataFresh, so it isn't fetched twice.
 */
export function refreshForJewelStore(): Promise<void> {
  if (gameInFlight || gameStale || gameUserId !== currentUserId()) return ensureGameDataFresh();
  return authService.flushPickedJewels().then(() => authService.refreshGameState());
}

/**
 * Profile tab: the user's profile name, achievements, and the game state for
 * its diamond and coin counts. Right after sign-up the chat-list header's
 * deferred /getGameState may not have arrived yet, so the tab fetches it too.
 */
export function ensureProfileDataFresh(): Promise<void> {
  if (profileInFlight) return profileInFlight;
  if (!profileStale && profileUserId === currentUserId()) return Promise.resolve();
  profileStale = false;
  profileUserId = currentUserId();
  profileInFlight = Promise.all([
    // Picks queued in chat first, so the counts include them.
    authService.flushPickedJewels().then(() => authService.refreshGameState()),
    authService.refreshUserProfile(),
    authService.refreshAchievements(),
    authService.refreshUserAchievements(true),
  ])
    .then(() => undefined)
    .finally(() => {
      profileInFlight = null;
    });
  return profileInFlight;
}

export function resetGameSyncForTests(): void {
  gameStale = true;
  profileStale = true;
  gameInFlight = null;
  profileInFlight = null;
  gameUserId = null;
  profileUserId = null;
  focusedGameScreens = 0;
  focusedProfileScreens = 0;
}
