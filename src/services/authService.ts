import * as SecureStore from 'expo-secure-store';
import { getAchievements } from '../gameserver/achievementsApi';
import * as authApi from '../gameserver/authApi';
import { bulkPickJewel } from '../gameserver/bulkPickJewelApi';
import { explodeBomb as explodeBombApi } from '../gameserver/explodeBombApi';
import { getFactories } from '../gameserver/getFactoriesApi';
import { getGameState } from '../gameserver/gameStateApi';
import { getNewTaskOnTaskCompletion } from '../gameserver/getNewTaskOnTaskCompletionApi';
import { getTasks } from '../gameserver/tasksApi';
import { getUserFactory } from '../gameserver/getUserFactoryApi';
import { getUserProfile } from '../gameserver/getUserProfileApi';
import { getUsersAchievement } from '../gameserver/userAchievementsApi';
import * as phoneAuthApi from '../gameserver/phoneAuthApi';
import {
  redeemAchievement as redeemAchievementApi,
  type RedeemAchievementResult,
} from '../gameserver/redeemAchievementApi';
import { startFactory as startFactoryApi } from '../gameserver/startFactoryApi';
import { stopFactory as stopFactoryApi } from '../gameserver/stopFactoryApi';
import { transferJewelsFromFactory as transferJewelsFromFactoryApi } from '../gameserver/transferJewelsFromFactoryApi';
import { setAuthTokenProvider, setUnauthorizedHandler, setRefreshHandler } from '../gameserver/client';
import { attemptRefreshAndRetry } from '../gameserver/tokenRefresh';
import { store } from '../store';
import { achievementsReceived } from '../store/slices/achievementsSlice';
import {
  authenticationStarted,
  authenticationFailed,
  displayNameUpdated,
  signedIn,
  signedOut,
} from '../store/slices/authSlice';
import { factoriesReceived } from '../store/slices/factorySlice';
import {
  gameStateReceived,
  pickedJewelsFlushed,
  stalePickedJewelsDropped,
} from '../store/slices/gameSlice';
import { tasksReceived } from '../store/slices/tasksSlice';
import { userAchievementsReceived } from '../store/slices/userAchievementsSlice';
import { userFactoriesReceived, factoryStarted, factoryStopped } from '../store/slices/userFactorySlice';
import { getGameServerTimeDelta, parseServerTimestamp } from './timeSyncService';
import * as chatService from './chatService';

export const COUNTRY_CODE = '91';

/**
 * Login/logout orchestration. Owns the only reads/writes of auth tokens —
 * always via expo-secure-store, never AsyncStorage/redux-persist (see
 * store/index.ts's persist whitelist comment).
 */

const ACCESS_TOKEN_KEY = 'jewelchat.accessToken';
const REFRESH_TOKEN_KEY = 'jewelchat.refreshToken';
const JID_KEY = 'jewelchat.jid';
const USER_ID_KEY = 'jewelchat.userId';
const PHONE_KEY = 'jewelchat.phone';
const DOMAIN_KEY = 'jewelchat.domain';
const DISPLAY_NAME_KEY = 'jewelchat.displayName';

export async function getStoredAccessToken(): Promise<string | null> {
  return SecureStore.getItemAsync(ACCESS_TOKEN_KEY);
}

export async function getStoredRefreshToken(): Promise<string | null> {
  return SecureStore.getItemAsync(REFRESH_TOKEN_KEY);
}

export async function getStoredDomain(): Promise<string | null> {
  return SecureStore.getItemAsync(DOMAIN_KEY);
}

export async function getStoredPhone(): Promise<string | null> {
  return SecureStore.getItemAsync(PHONE_KEY);
}

export async function updateAccessToken(accessToken: string): Promise<void> {
  await SecureStore.setItemAsync(ACCESS_TOKEN_KEY, accessToken);
}

async function storeSession(args: {
  accessToken: string;
  refreshToken: string;
  jid?: string;
  userId?: string;
  phone?: string;
  domain?: string;
}): Promise<void> {
  const writes = [
    SecureStore.setItemAsync(ACCESS_TOKEN_KEY, args.accessToken),
    SecureStore.setItemAsync(REFRESH_TOKEN_KEY, args.refreshToken),
  ];
  if (args.jid !== undefined) writes.push(SecureStore.setItemAsync(JID_KEY, args.jid));
  if (args.userId !== undefined) writes.push(SecureStore.setItemAsync(USER_ID_KEY, args.userId));
  if (args.phone !== undefined) writes.push(SecureStore.setItemAsync(PHONE_KEY, args.phone));
  if (args.domain !== undefined) writes.push(SecureStore.setItemAsync(DOMAIN_KEY, args.domain));
  await Promise.all(writes);
}

async function clearSession(): Promise<void> {
  await Promise.all([
    SecureStore.deleteItemAsync(ACCESS_TOKEN_KEY),
    SecureStore.deleteItemAsync(REFRESH_TOKEN_KEY),
    SecureStore.deleteItemAsync(JID_KEY),
    SecureStore.deleteItemAsync(USER_ID_KEY),
    SecureStore.deleteItemAsync(PHONE_KEY),
    SecureStore.deleteItemAsync(DOMAIN_KEY),
    SecureStore.deleteItemAsync(DISPLAY_NAME_KEY),
  ]);
}

/** Best-effort: fetches the signed-in user's server profile name into Redux + SecureStore. */
export async function refreshUserProfile(): Promise<void> {
  const { status, userId } = store.getState().auth;
  if (status !== 'signedIn' || !userId) return;
  const numericUserId = Number(userId);
  if (!Number.isFinite(numericUserId)) return;
  try {
    const result = await getUserProfile(numericUserId);
    const serverName = result?.user?.name?.trim();
    if (serverName && !isUnsetName(serverName)) {
      store.dispatch(displayNameUpdated(serverName));
      await SecureStore.setItemAsync(DISPLAY_NAME_KEY, serverName);
    }
  } catch (err) {
    if (__DEV__) console.log('[refreshUserProfile] failed', err);
  }
}

/** Wires the gameserver client's Authorization header + 401 handling. Call once at startup. */
export function configureGameserverAuth(): void {
  setAuthTokenProvider(getStoredAccessToken);
  setUnauthorizedHandler(() => {
    void logout();
  });
  setRefreshHandler(attemptRefreshAndRetry);
}

/**
 * Best-effort: fetches score/jewels and stores them in Redux. No-ops if
 * not signed in; swallows failures — game-state staleness isn't worth
 * surfacing an error for on a login/foreground path.
 */
export async function refreshGameState(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  try {
    const state = await getGameState();
    if (state) store.dispatch(gameStateReceived(state));
  } catch {
    // best-effort
  }
}

/**
 * Best-effort: fetches the Game tab's task list and stores it in Redux.
 * No-ops if not signed in; swallows failures — same fire-and-forget
 * treatment as refreshGameState.
 */
export async function refreshTasks(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') {
    if (__DEV__) console.log('[refreshTasks] skipped, not signed in');
    return;
  }
  try {
    const tasks = await getTasks();
    if (tasks) {
      if (__DEV__) console.log('[refreshTasks] received', tasks.length, 'tasks');
      store.dispatch(tasksReceived(tasks));
    } else if (__DEV__) {
      console.log('[refreshTasks] server returned error:true');
    }
  } catch (err) {
    if (__DEV__) console.log('[refreshTasks] request failed', err);
  }
}

/**
 * Best-effort: fetches the Factory page's static catalog (factory
 * definitions + material costs) and stores it in Redux — but only if it
 * isn't already there. Unlike refreshGameState/refreshTasks, this is
 * reference data (see factorySlice's doc comment), so once populated it's
 * persisted across relaunches and never re-fetched.
 */
export async function refreshFactories(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  if (store.getState().factory.factories) return;
  try {
    const result = await getFactories();
    if (result) store.dispatch(factoriesReceived(result));
  } catch {
    // best-effort
  }
}

/**
 * Best-effort: fetches the signed-in user's per-factory run state
 * (is_on/start_time) and stores it in Redux. No-ops if not signed in;
 * swallows failures — same fire-and-forget treatment as refreshTasks.
 */
export async function refreshUserFactory(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  try {
    const userFactories = await getUserFactory();
    if (userFactories) store.dispatch(userFactoriesReceived(userFactories));
  } catch (err) {
    if (__DEV__) console.log('[refreshUserFactory] failed', err);
  }
}

/**
 * Best-effort: fetches the Profile tab's achievement catalog (definitions +
 * diamond rewards) and stores it in Redux — but only if it isn't already
 * there. Reference data, like refreshFactories, so once populated it's
 * persisted across relaunches and never re-fetched.
 */
export async function refreshAchievements(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  if (store.getState().achievements.achievements) return;
  try {
    const achievements = await getAchievements();
    if (achievements) store.dispatch(achievementsReceived(achievements));
  } catch (err) {
    if (__DEV__) console.log('[refreshAchievements] failed', err);
  }
}

/**
 * Best-effort: fetches the signed-in user's per-achievement progress
 * (level) and stores it in Redux — but only if it isn't already there.
 * Unlike refreshUserFactory, this is skipped whenever userAchievements is
 * already populated (an explicit choice for this feature — see
 * userAchievementsSlice.ts's doc comment), so it fetches once per cold
 * launch and no-ops on every subsequent foreground within the same
 * session.
 */
export async function refreshUserAchievements(force = false): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  if (!force && store.getState().userAchievements.userAchievements) return;
  try {
    const userAchievements = await getUsersAchievement();
    if (userAchievements) store.dispatch(userAchievementsReceived(userAchievements));
  } catch (err) {
    if (__DEV__) console.log('[refreshUserAchievements] failed', err);
  }
}

/**
 * POST /redeemAchievement { id } for a completed UserAchievement row.
 * On success, refreshes game state (newly credited diamonds) and forces a
 * refetch of userAchievements so the row's level/target advances immediately.
 * Also refetches both when the server says the row isn't redeemable, so the
 * checklist re-syncs with the server's view (level, progress).
 *
 * Returns null on success, else a user-facing reason it wasn't paid out.
 */
export async function redeemAchievement(userAchievementId: number): Promise<string | null> {
  let result: RedeemAchievementResult;
  try {
    result = await redeemAchievementApi(userAchievementId);
  } catch (err) {
    if (__DEV__) console.log('[redeemAchievement] failed', err);
    return "Couldn't reach the game server. Check your connection and try again.";
  }
  await Promise.all([refreshGameState(), refreshUserAchievements(true)]);
  if (result.ok) return null;
  if (__DEV__) console.log('[redeemAchievement] not redeemed', { userAchievementId, result });
  if (result.reason === 'incomplete') {
    return `This achievement isn't complete yet (${Math.floor(result.percent)}% done).`;
  }
  return result.message === 'Illegal action'
    ? "This achievement can't be redeemed yet. Reach its level first."
    : (result.message ?? "This achievement couldn't be redeemed.");
}

/**
 * POST /startFactory for the given factory. On success, dispatches
 * factoryStarted so FactoryScreen's card flips to its running layout
 * (rotating jewel, counting-down duration, Stop CTA) immediately, without
 * waiting for a /getUserFactory round-trip. Returns whether it started.
 */
export async function startFactory(factoryId: number): Promise<boolean> {
  try {
    const startTime = await startFactoryApi(factoryId);
    if (startTime === null) {
      if (__DEV__) console.log('[startFactory] server returned error:true', { factoryId });
      return false;
    }
    store.dispatch(
      factoryStarted({ factoryId, startTime, userId: Number(store.getState().auth.userId) || 0 }),
    );
    // Starting a factory consumes its materials from the jewel store —
    // refresh game.jewels so the reduced counts show up immediately, same
    // as stopFactory/transferJewelsFromFactory below.
    void refreshGameState();
    return true;
  } catch (err) {
    if (__DEV__) console.log('[startFactory] failed', err);
    return false;
  }
}

/**
 * POST /stopFactory — ends a running factory early (costs the diamonds
 * shown on FactoryScreen's Stop CTA, per factory.diamond). On success,
 * optimistically flips the local run-state to idle and refreshes game
 * state (spent diamonds) + the canonical user-factory rows.
 */
export async function stopFactory(factoryId: number): Promise<boolean> {
  try {
    const ok = await stopFactoryApi(factoryId);
    if (ok) {
      store.dispatch(factoryStopped({ factoryId }));
      void refreshGameState();
      void refreshUserFactory();
    } else if (__DEV__) {
      console.log('[stopFactory] server returned error:true', { factoryId });
    }
    return ok;
  } catch (err) {
    if (__DEV__) console.log('[stopFactory] failed', err);
    return false;
  }
}

/**
 * POST /transferJewelsFromFactory — claims a finished factory's output
 * (FactoryScreen's "Transfer jewel to Jewel Store" CTA, shown once the
 * countdown hits zero). Same optimistic-flip + refresh treatment as
 * stopFactory.
 */
export async function transferJewelsFromFactory(factoryId: number): Promise<boolean> {
  try {
    const ok = await transferJewelsFromFactoryApi(factoryId);
    if (ok) {
      store.dispatch(factoryStopped({ factoryId }));
      void refreshGameState();
      void refreshUserFactory();
    } else if (__DEV__) {
      console.log('[transferJewelsFromFactory] server returned error:true', { factoryId });
    }
    return ok;
  } catch (err) {
    if (__DEV__) console.log('[transferJewelsFromFactory] failed', err);
    return false;
  }
}

/**
 * Best-effort: flushes any queued game.pickedJewels to POST /bulkPickJewelVerified.
 * No-ops if the queue is empty or not signed in, so every call site (leaving
 * ChatDetailScreen, backgrounding, foregrounding) can call this
 * unconditionally. Whenever the server answers, the sent picks leave the queue:
 * credited ones re-fetch game state so game.jewels reflects the new counts;
 * refused ones (`error:true` or an HTTP error) are dropped, so one bad batch
 * never blocks later picks. Only when no answer came back (offline, timeout,
 * 401, gateway error; see bulkPickJewel) does the queue stay for the next trigger.
 */
let flushInFlight: Promise<void> | null = null;

/**
 * Sends queued jewel picks to POST /bulkPickJewelVerified. One flush at a
 * time: several triggers fire together (foreground, leaving a chat, opening
 * the jewel store), and two concurrent requests carrying the same queue were
 * each credited by the server, so a picked jewel counted twice (e2e M03).
 * A call made while a flush runs shares it.
 */
export function flushPickedJewels(): Promise<void> {
  if (!flushInFlight) {
    flushInFlight = doFlushPickedJewels().finally(() => {
      flushInFlight = null;
    });
  }
  return flushInFlight;
}

async function doFlushPickedJewels(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  // Drop picks with a pre-audience code first (jewels from before the 2026-12-24
  // server change; they're lost). The server refuses the whole request over one,
  // so they would otherwise block every later pick. Synchronous, with no await
  // before reading the queue below, so the count cleared on success is still
  // exactly what was sent.
  if ((store.getState().game.pickedJewels ?? []).length > 0) {
    store.dispatch(stalePickedJewelsDropped());
  }
  const picked = store.getState().game.pickedJewels ?? [];
  if (picked.length === 0) return;
  if (__DEV__) console.log('[flushPickedJewels] flushing', picked);
  try {
    const outcome = await bulkPickJewel(picked);
    // Only what was sent, either way: a jewel picked during the request stays queued.
    store.dispatch(pickedJewelsFlushed(picked.length));
    if (outcome === 'credited') {
      if (__DEV__) console.log('[flushPickedJewels] credited, cleared sent picks, refreshing game state');
      void refreshGameState();
    } else if (__DEV__) {
      console.log('[flushPickedJewels] server refused the batch, dropped the sent picks');
    }
  } catch (err) {
    // No answer from the server: the picks stay queued, retried on the next trigger.
    if (__DEV__) console.log('[flushPickedJewels] no response, keeping queue', err);
  }
}

const explodingTaskIds = new Set<number>();

/**
 * Best-effort, deduped per task row id: explodes a bomb task server-side
 * and requests the next task. Deduped because the countdown driving this
 * can be mounted on both GameScreen's card and TaskDetailScreen's top card
 * simultaneously (React Navigation keeps prior stack screens mounted), and
 * separately via the foreground/cold-launch catch-up scan
 * (checkForExplodedBombs) — without this, the same explosion could fire
 * twice. Deliberately does NOT refresh tasks/game state itself — the live
 * (on-screen) callers show an explosion Lottie first and only refresh once
 * the user dismisses it (see refreshAfterBombExplosion); the headless
 * catch-up scan refreshes immediately since there's no UI to wait on.
 * Returns whether the explosion was recorded server-side.
 */
export async function explodeBomb(taskId: number, id: number): Promise<boolean> {
  if (explodingTaskIds.has(id)) return false;
  explodingTaskIds.add(id);
  try {
    const ok = await explodeBombApi(taskId, id);
    if (ok) {
      void getNewTaskOnTaskCompletion();
    } else if (__DEV__) {
      console.log('[explodeBomb] server returned error:true', { taskId, id });
    }
    return ok;
  } catch (err) {
    if (__DEV__) console.log('[explodeBomb] failed', err);
    return false;
  } finally {
    explodingTaskIds.delete(id);
  }
}

/** Call once a bomb explosion's flow has fully settled (its Lottie dismissed, or immediately for the headless catch-up scan) to pull the updated task list + game state. */
export async function refreshAfterBombExplosion(): Promise<void> {
  await Promise.all([refreshGameState(), refreshTasks()]);
}

/**
 * Call on app foreground/cold launch: explodes any bomb tasks whose
 * deadline (completed_at, UTC) already passed while backgrounded/closed,
 * so a user who never had the countdown on screen still gets the
 * explosion applied. No Lottie here (nothing to show it to) — refreshes
 * immediately after.
 */
export async function checkForExplodedBombs(): Promise<void> {
  if (store.getState().auth.status !== 'signedIn') return;
  const tasks = store.getState().tasks.tasks ?? [];
  const delta = (await getGameServerTimeDelta()) ?? 0;
  const gameNow = Date.now() + delta;
  const overdue = tasks.filter(
    (t) => t.is_bomb === 1 && !t.done && t.completed_at && parseServerTimestamp(t.completed_at) <= gameNow,
  );
  if (overdue.length === 0) return;
  for (const t of overdue) await explodeBomb(t.task_id, t.id);
  await refreshAfterBombExplosion();
}

/**
 * The game server's name for an account that has never set one: every new
 * /registerPhoneNumber row and every admin reset gets it.
 */
export const PLACEHOLDER_NAME = 'defaultJCUname';

/** True when the server-side name is missing or still the placeholder. */
export function isUnsetName(name: string | null | undefined): boolean {
  const trimmed = (name ?? '').trim();
  return !trimmed || trimmed === PLACEHOLDER_NAME;
}

/** Phone/OTP sign-up flow — see gameserver/phoneAuthApi.ts for the wire contract. */
export async function requestOtp(
  phone: string,
): Promise<{ userId: number; active: boolean; domain: string; name: string }> {
  const result = await phoneAuthApi.registerPhoneNumber(`${COUNTRY_CODE}${phone}`);
  return { userId: result.userId, active: result.active, domain: result.domain, name: result.name ?? '' };
}

export async function verifyOtp(
  userId: number,
  code: string,
  params: { phone: string; domain: string },
): Promise<void> {
  const { refreshToken } = await phoneAuthApi.verifyCode(userId, code);
  const { accessToken } = await phoneAuthApi.getAccessToken(refreshToken);
  // Backend-controlled domain assumed free of JID-reserved characters (@, /, whitespace).
  const jid = `${userId}@${params.domain}`;
  await storeSession({
    accessToken,
    refreshToken,
    jid,
    userId: String(userId),
    phone: `${COUNTRY_CODE}${params.phone}`,
    domain: params.domain,
  });
  // Chat first: connect and seed the welcome chat while the user is still on
  // the name/referral screens, so the Chat tab is ready when they get there.
  startChatWarmup(jid, refreshToken);
}

let welcomeSeed: Promise<void> | null = null;

/**
 * Connects XMPP (unless already up) and seeds the Team Jewel Chat welcome
 * conversation (/getJewels, once per process). Runs right after the OTP
 * verifies and again from completeAuth, where it's a no-op if it already ran.
 * Push registration waits for sign-in (chatService's 'connected' handler).
 */
function startChatWarmup(jid: string | null, refreshToken: string | null): void {
  if (jid && refreshToken) chatService.connectIfIdle(jid, refreshToken);
  if (!welcomeSeed) {
    // Best-effort: a hiccup seeding the welcome bot contact/messages must
    // never block sign-in itself. The .catch is required, not just the
    // `void`: an uncaught rejection throws up a LogBox overlay in dev that
    // covers the already-navigated-to screen.
    welcomeSeed = chatService.seedWelcomeContact().catch((err) => {
      if (__DEV__) console.warn('[authService] seedWelcomeContact failed (non-fatal):', err);
      welcomeSeed = null; // let completeAuth retry
    });
  }
}

/**
 * Chat first: the one game-server call startup makes, /getGameState for the
 * chat-list header (level, diamonds, gems) and the jewel-capacity check, once
 * the chat sync is done. The rest of the game data loads when a game screen
 * opens (gameSyncService).
 */
export function scheduleChatHeaderRefresh(): void {
  void chatService.whenChatSynced().then(() => refreshGameState());
}

export async function resendOtp(userId: number): Promise<void> {
  await phoneAuthApi.resendVcode(userId);
}

export async function completeAuth(userId: number, displayName?: string): Promise<void> {
  const [jid, refreshToken] = await Promise.all([
    SecureStore.getItemAsync(JID_KEY),
    getStoredRefreshToken(),
  ]);
  const resolvedName = displayName ?? PLACEHOLDER_NAME;
  if (!isUnsetName(resolvedName)) {
    await SecureStore.setItemAsync(DISPLAY_NAME_KEY, resolvedName);
  }
  store.dispatch(
    signedIn({ userId: String(userId), jid: jid ?? '', displayName: resolvedName }),
  );
  // Usually already started by verifyOtp; this only fills in what didn't
  // run (seeding is never awaited here: it must not block sign-in).
  startChatWarmup(jid, refreshToken);
  // The session may have connected before sign-in finished, when push
  // registration was held back.
  if (jid) chatService.registerPushIfConnected(jid);
  scheduleChatHeaderRefresh();
}

/**
 * Saves the signed-in user's display name. Uses /updateProfileName rather than
 * /initialDetails: the latter only writes `name` when a valid referrer is also
 * supplied, so a user who skips the referral step would lose their name.
 */
export async function saveProfileName(name: string): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error('Please enter your name.');
  await phoneAuthApi.updateProfileName(trimmed);
  await SecureStore.setItemAsync(DISPLAY_NAME_KEY, trimmed);
  store.dispatch(displayNameUpdated(trimmed));
}

/** Saves the signed-in user's status line (shown to others on their profile). Empty clears it. */
export async function saveProfileStatus(status: string): Promise<void> {
  await phoneAuthApi.updateProfileStatus(status.trim());
}

/**
 * First-time users only. /initialDetails overwrites `name` with whatever it's
 * sent, so the name saved on the previous screen is sent again alongside the
 * reference.
 */
export async function submitReference(
  userId: number,
  referrerPhone: string,
  name: string,
): Promise<void> {
  await phoneAuthApi.initialDetails(`${COUNTRY_CODE}${referrerPhone}`, name.trim());
  await completeAuth(userId, name.trim());
}

export async function login(username: string, password: string): Promise<void> {
  store.dispatch(authenticationStarted());
  try {
    const { tokens, user } = await authApi.login({ username, password });
    await storeSession({
      accessToken: tokens.accessToken,
      refreshToken: tokens.refreshToken,
      jid: user.jid,
    });
    store.dispatch(
      signedIn({ userId: user.userId, jid: user.jid, displayName: user.displayName }),
    );
    // The chat server accepts the same access token as the SASL password —
    // the game server is the identity provider for both REST and XMPP.
    chatService.connect(user.jid, tokens.accessToken);
    // Game data loads when a game screen opens (gameSyncService).
    scheduleChatHeaderRefresh();
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Login failed';
    store.dispatch(authenticationFailed(message));
    throw error;
  }
}

let logoutPromise: Promise<void> | null = null;

/**
 * Single-flight: reachable both from user-initiated sign-out and from
 * tokenRefresh.ts's refresh-failure path, so concurrent 401s that all
 * exhaust their retry must collapse into one sign-out, not re-run the body
 * (and re-dispatch signedOut) once per caller.
 */
export function logout(): Promise<void> {
  if (!logoutPromise) {
    logoutPromise = (async () => {
      await chatService.teardownForLogout();
      welcomeSeed = null; // the next account seeds its own welcome chat
      await clearSession();
      store.dispatch(signedOut());
    })().finally(() => {
      logoutPromise = null;
    });
  }
  return logoutPromise;
}

/** Call at app startup: if a session exists, restore it locally without prompting for login. */
export async function restoreSession(): Promise<void> {
  const [accessToken, refreshToken, jid, userId, storedDisplayName] = await Promise.all([
    getStoredAccessToken(),
    getStoredRefreshToken(),
    SecureStore.getItemAsync(JID_KEY),
    SecureStore.getItemAsync(USER_ID_KEY),
    SecureStore.getItemAsync(DISPLAY_NAME_KEY),
  ]);
  if (!accessToken || !refreshToken || !jid || !userId) {
    // Covers both "never signed in" and a partial/interrupted write.
    await clearSession();
    store.dispatch(signedOut());
    return;
  }

  // Optimistic/local restore — no "whoami" endpoint exists for phone-auth'd
  // users. Token validity is checked lazily: the first authenticated
  // gameserverClient request either succeeds or 401s into tokenRefresh.ts's
  // attemptRefreshAndRetry, which refreshes-and-retries or calls logout().
  store.dispatch(signedIn({ userId, jid, displayName: storedDisplayName || PLACEHOLDER_NAME }));
  // Runs the exact same catch-up as a background->foreground transition
  // (see useAppState.ts/reconnectChat): connects, flushes the outgoing
  // queue, resumes any media upload interrupted mid-upload, and backfills
  // MAM history since the last recorded background time. A cold launch
  // (app fully killed, not just backgrounded) is otherwise indistinguishable
  // from "was backgrounded indefinitely," so it needs the same resync —
  // this used to only call chatService.connect(), which left MAM history
  // fetched nowhere on a cold launch.
  void chatService.resyncAfterForeground(jid, refreshToken);
  // Chat first: no other game-server call here. Tasks (and overdue bombs),
  // factories, the game clock, the profile and achievements load when the
  // Game tab, factory, jewel store or Profile tab opens (gameSyncService).
  scheduleChatHeaderRefresh();
}

/** Call on the app's background-to-active transition: no-ops if not signed in. */
export async function reconnectChat(): Promise<void> {
  const [jid, refreshToken] = await Promise.all([
    SecureStore.getItemAsync(JID_KEY),
    getStoredRefreshToken(),
  ]);
  if (jid && refreshToken) {
    await chatService.resyncAfterForeground(jid, refreshToken);
  }
}
