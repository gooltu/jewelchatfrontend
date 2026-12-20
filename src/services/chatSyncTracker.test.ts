import {
  configureChatSyncTracker,
  isResyncRunning,
  resetChatSyncTrackerForTests,
  track,
  whenChatSynced,
} from './chatSyncTracker';

let live = false;

beforeEach(() => {
  jest.useFakeTimers();
  resetChatSyncTrackerForTests();
  live = false;
  configureChatSyncTracker(() => live);
});

afterEach(() => {
  jest.useRealTimers();
});

function deferred() {
  let resolve!: () => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false;
  void promise.then(() => {
    done = true;
  });
  await Promise.resolve();
  await Promise.resolve();
  await Promise.resolve();
  return done;
}

describe('chatSyncTracker', () => {
  it('resolves at once when live and no sync is running', async () => {
    live = true;
    expect(await settled(whenChatSynced())).toBe(true);
  });

  it('waits for a running sync, then resolves', async () => {
    live = true;
    const sync = deferred();
    const tracked = track(sync.promise, 'resync');
    const waiting = whenChatSynced();
    expect(await settled(waiting)).toBe(false);
    sync.resolve();
    await tracked;
    expect(await settled(waiting)).toBe(true);
  });

  it('releases waiters when the sync fails', async () => {
    const sync = deferred();
    const tracked = track(sync.promise);
    const waiting = whenChatSynced();
    sync.reject(new Error('offline'));
    await tracked;
    expect(await settled(waiting)).toBe(true);
  });

  it('waits for the next sync while still connecting', async () => {
    const waiting = whenChatSynced();
    expect(await settled(waiting)).toBe(false);
    live = true;
    const sync = deferred();
    const tracked = track(sync.promise);
    sync.resolve();
    await tracked;
    expect(await settled(waiting)).toBe(true);
  });

  it('gives up after the timeout so offline never blocks', async () => {
    const waiting = whenChatSynced(1_000);
    jest.advanceTimersByTime(1_000);
    expect(await settled(waiting)).toBe(true);
  });

  it('reports a running resync only for resyncs', async () => {
    const connectSync = deferred();
    const t1 = track(connectSync.promise);
    expect(isResyncRunning()).toBe(false);
    const resync = deferred();
    const t2 = track(resync.promise, 'resync');
    expect(isResyncRunning()).toBe(true);
    resync.resolve();
    connectSync.resolve();
    await Promise.all([t1, t2]);
    expect(isResyncRunning()).toBe(false);
  });
});
