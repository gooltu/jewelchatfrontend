import AsyncStorage from '@react-native-async-storage/async-storage';
import { getGameServerTime } from '../gameserver/timeApi';
import { getChatServerTime } from '../chatserver/entityTime';

const DELTA_CHAT_KEY = 'jewelchat.serverTimeDeltaChat';
const DELTA_GAME_KEY = 'jewelchat.serverTimeDeltaGame';
/** The catch-up start point (catchUpCheckpoint.ts). The key's name is from when
 * it only ever held the last background time; kept so installs keep theirs. */
const CAUGHT_UP_CHAT_TIME_KEY = 'jewelchat.backgroundChatTime';

/**
 * Queries both servers' current time and persists, against a single shared
 * app-clock reading (`appTime`) taken right before both queries fire:
 *   deltaChat = chatServerTime - appTime
 *   deltaGame = gameServerTime - appTime
 * Used later to reconcile chat-server-stamped history timestamps against
 * the app's/game server's clock. Best-effort: failures are logged (dev
 * only) and swallowed so a transient failure here never breaks the chat
 * connection.
 */
export async function syncServerTimeDelta(): Promise<void> {
  try {
    const appTime = Date.now();
    const [chatServerTime, gameServerTime] = await Promise.all([
      getChatServerTime(),
      getGameServerTime(),
    ]);
    const deltaChat = chatServerTime - appTime;
    const deltaGame = gameServerTime - appTime;
    await Promise.all([
      AsyncStorage.setItem(DELTA_CHAT_KEY, String(deltaChat)),
      AsyncStorage.setItem(DELTA_GAME_KEY, String(deltaGame)),
    ]);
    if (__DEV__) {
      console.log(
        `[timeSync] appTime=${appTime} chatServerTime=${chatServerTime} gameServerTime=${gameServerTime} deltaChat=${deltaChat}ms deltaGame=${deltaGame}ms`,
      );
    }
  } catch (error) {
    if (__DEV__) {
      console.log('[timeSync] failed to sync server time deltas:', error);
    }
  }
}

/** Reads back the persisted chat-server delta (ms), or null if never successfully synced. */
export async function getChatServerTimeDelta(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(DELTA_CHAT_KEY);
  return raw !== null ? Number(raw) : null;
}

/** Reads back the persisted game-server delta (ms), or null if never successfully synced. */
export async function getGameServerTimeDelta(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(DELTA_GAME_KEY);
  return raw !== null ? Number(raw) : null;
}

/**
 * Persists "this device has every message up to now", as an estimate of the
 * chat server's clock (appTime + deltaChat): the next history catch-up
 * starts there. Called by catchUpCheckpoint.ts only while the device really
 * is caught up. No-op if a chat-server delta hasn't been established yet
 * (the next heartbeat records it once one has).
 */
export async function recordCaughtUpChatTime(): Promise<void> {
  const deltaChat = await getChatServerTimeDelta();
  if (deltaChat === null) return;

  const chatTime = Date.now() + deltaChat;
  await AsyncStorage.setItem(CAUGHT_UP_CHAT_TIME_KEY, String(chatTime));
  if (__DEV__) {
    console.log(`[timeSync] caught up as of chatServerTime=${chatTime}`);
  }
}

/** The persisted catch-up start point (chat-server ms), or null if never recorded. */
export async function getCaughtUpChatTime(): Promise<number | null> {
  const raw = await AsyncStorage.getItem(CAUGHT_UP_CHAT_TIME_KEY);
  return raw !== null ? Number(raw) : null;
}

/** Logout: the next account on this device starts from its own sign-in. */
export async function clearCaughtUpChatTime(): Promise<void> {
  await AsyncStorage.removeItem(CAUGHT_UP_CHAT_TIME_KEY);
}

/**
 * Parses a "YYYY-MM-DD HH:mm:ss" backend timestamp (no timezone marker,
 * confirmed UTC — e.g. GameTask.completed_at) explicitly as UTC. A bare
 * `new Date(str)` on this non-ISO ("space" instead of "T", no "Z") format
 * is interpreted as local time by some JS engines, which would silently
 * shift a bomb countdown by the device's UTC offset.
 */
export function parseServerTimestamp(value: string): number {
  const [datePart, timePart] = value.split(' ');
  if (!datePart || !timePart) return NaN;
  const [year, month, day] = datePart.split('-').map(Number);
  const [hour, minute, second] = timePart.split(':').map(Number);
  return Date.UTC(year, month - 1, day, hour, minute, second);
}

/**
 * Factory endpoints (/startFactory, /getUserFactory) have been observed
 * sending start_time in several different shapes: a numeric string of
 * epoch seconds (e.g. "1789456675"), a full ISO-8601 string (e.g.
 * "2026-09-21T07:26:39.000Z" — has an explicit "T"/"Z", so it's unambiguous
 * for a bare `new Date()` unlike the non-ISO format below), or the same
 * "YYYY-MM-DD HH:mm:ss" format parseServerTimestamp handles elsewhere in
 * the app. Tries each in turn; never throws — returns NaN if none match,
 * so callers can treat that the same as any other failed fetch.
 */
export function parseFlexibleServerTimestamp(value: string): number {
  if (/^\d+$/.test(value)) return Number(value) * 1000;
  if (value.includes('T')) return new Date(value).getTime();
  return parseServerTimestamp(value);
}
