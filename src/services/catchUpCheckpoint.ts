/**
 * Bookkeeping for the history catch-up's start point: the chat-server time up
 * to which this device is known to have every message (persisted by
 * timeSyncService, under the key that used to hold the last background
 * time). The next catch-up (foreground, cold launch, reconnect) starts there.
 *
 * It only moves forward while the device really is caught up: a live session
 * and no catch-up running or failed since the session started. Then it's
 * recorded when a catch-up finishes, every HEARTBEAT_MS while live (so a kill
 * or crash in the foreground loses at most that much, plus the catch-up's
 * overlap covers it), and on going to the background.
 *
 * Why not just "the time the app went to the background", as before:
 * - a device killed or crashed before it was ever backgrounded (e.g. right
 *   after signing in) had no start point at all, so nothing was fetched;
 * - backgrounding in the middle of a catch-up recorded "now", skipping
 *   whatever that catch-up hadn't fetched yet;
 * - the time survived logout, so the next account on the device inherited it.
 *
 * Pure state + an injected `record` callback, so it's testable on its own;
 * chatService drives it.
 */

export const HEARTBEAT_MS = 30_000;

let live = false;
let inFlight = 0;
let failedSinceIdle = false;
let caughtUp = false;
let record: () => Promise<void> = async () => {};

/** `recordFn` persists "caught up as of now" (timeSyncService.recordCaughtUpChatTime). */
export function configureCatchUpCheckpoint(recordFn: () => Promise<void>): void {
  record = recordFn;
}

function persist(): void {
  record().catch((error) => {
    if (__DEV__) console.log('[catchUp] recording the checkpoint failed:', error);
  });
}

function markIfLive(): void {
  if (!live) return;
  caughtUp = true;
  persist();
}

/** The XMPP session is up. Not caught up by itself: a catch-up may be due. */
export function sessionWentLive(): void {
  live = true;
}

/** The session is gone (drop, background, logout): stop advancing. */
export function sessionEnded(): void {
  live = false;
  caughtUp = false;
}

/** Call synchronously when a catch-up becomes due (before any await), so
 * nothing marks the device caught up while it's pending. */
export function beginCatchUp(): void {
  inFlight += 1;
  caughtUp = false;
}

/** Pair of beginCatchUp. Once none are running and none failed, the device
 * is caught up (if the session is still live). A failure keeps the old start
 * point until a later catch-up succeeds. */
export function endCatchUp(ok: boolean): void {
  inFlight = Math.max(0, inFlight - 1);
  if (!ok) failedSinceIdle = true;
  if (inFlight > 0) return;
  const failed = failedSinceIdle;
  failedSinceIdle = false;
  if (!failed) markIfLive();
}

/** For a session with nothing to catch up (a fresh sign-in): caught up now,
 * unless a catch-up is running. */
export function markCaughtUpIfIdle(): void {
  if (inFlight === 0) markIfLive();
}

/** Re-records "caught up as of now" if it still is: the periodic heartbeat,
 * and the moment the app goes to the background (call before disconnecting). */
export function recordIfCaughtUp(): void {
  if (caughtUp && live) persist();
}

export function isCaughtUp(): boolean {
  return caughtUp && live;
}

/** Logout / tests: forget everything. */
export function resetCatchUpCheckpoint(): void {
  live = false;
  inFlight = 0;
  failedSinceIdle = false;
  caughtUp = false;
}
