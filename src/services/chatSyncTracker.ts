/**
 * Tracks the chat sync that runs after a (re)connect (foreground/cold-launch
 * resync, or a fresh sign-in's first post-connect work), so game-server work
 * can wait for it: chat calls go first (see gameSyncService).
 *
 * Pure state + an injected "is the chat session live" check, so it's testable
 * on its own; chatService drives it.
 */

let inFlight = 0;
let resyncsInFlight = 0;
let waiters: (() => void)[] = [];
let isLive: () => boolean = () => false;

/** `liveFn` reports whether the XMPP session is up right now. */
export function configureChatSyncTracker(liveFn: () => boolean): void {
  isLive = liveFn;
}

function settle(): void {
  if (inFlight > 0) return;
  const pending = waiters;
  waiters = [];
  for (const resolve of pending) resolve();
}

/** Tracks one sync. Its outcome doesn't matter: a failed sync still releases waiters. */
export function track(sync: Promise<unknown>, kind: 'resync' | 'connect' = 'connect'): Promise<void> {
  inFlight += 1;
  if (kind === 'resync') resyncsInFlight += 1;
  return sync.then(
    () => undefined,
    () => undefined,
  ).finally(() => {
    inFlight -= 1;
    if (kind === 'resync') resyncsInFlight -= 1;
    settle();
  });
}

/** True while a foreground/cold-launch resync is running: it does the
 * time sync and group-room sync itself, so the 'connected' handler skips them. */
export function isResyncRunning(): boolean {
  return resyncsInFlight > 0;
}

/**
 * Resolves once no chat sync is running and the session is live, or once the
 * next sync settles if none has started yet (a connect still in progress), or
 * after `timeoutMs` at the latest, so being offline never blocks the caller.
 */
export function whenChatSynced(timeoutMs = 20_000): Promise<void> {
  if (inFlight === 0 && isLive()) return Promise.resolve();
  return new Promise((resolve) => {
    const timer = setTimeout(done, timeoutMs);
    function done(): void {
      clearTimeout(timer);
      waiters = waiters.filter((w) => w !== done);
      resolve();
    }
    waiters.push(done);
  });
}

export function resetChatSyncTrackerForTests(): void {
  inFlight = 0;
  resyncsInFlight = 0;
  waiters = [];
  isLive = () => false;
}
