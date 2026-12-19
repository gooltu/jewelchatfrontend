import {
  beginCatchUp,
  configureCatchUpCheckpoint,
  endCatchUp,
  isCaughtUp,
  markCaughtUpIfIdle,
  recordIfCaughtUp,
  resetCatchUpCheckpoint,
  sessionEnded,
  sessionWentLive,
} from './catchUpCheckpoint';

const record = jest.fn(async () => {});

beforeEach(() => {
  resetCatchUpCheckpoint();
  record.mockClear();
  configureCatchUpCheckpoint(record);
});

describe('catchUpCheckpoint', () => {
  it('a fresh sign-in (nothing to catch up) is caught up once live', () => {
    sessionWentLive();
    markCaughtUpIfIdle();
    expect(isCaughtUp()).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
    // ... so a kill before the first background still has a start point:
    // the heartbeat keeps it current.
    recordIfCaughtUp();
    expect(record).toHaveBeenCalledTimes(2);
  });

  it('cold launch / foreground: only caught up once the catch-up finishes', () => {
    beginCatchUp(); // resyncAfterForeground, before connecting
    sessionWentLive();
    markCaughtUpIfIdle(); // the 'connected' handler
    recordIfCaughtUp(); // a heartbeat mid-catch-up
    expect(isCaughtUp()).toBe(false);
    expect(record).not.toHaveBeenCalled();
    endCatchUp(true);
    expect(isCaughtUp()).toBe(true);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it('backgrounding in the middle of a catch-up keeps the older start point', () => {
    beginCatchUp();
    sessionWentLive();
    recordIfCaughtUp(); // useAppState on background
    sessionEnded();
    endCatchUp(false); // the cut-off catch-up fails
    expect(record).not.toHaveBeenCalled();
  });

  it('waits for every pending catch-up (foreground resync + drop) and none may fail', () => {
    beginCatchUp();
    beginCatchUp();
    sessionWentLive();
    endCatchUp(true);
    expect(isCaughtUp()).toBe(false);
    endCatchUp(false);
    expect(isCaughtUp()).toBe(false);
    expect(record).not.toHaveBeenCalled();
    // A later catch-up that succeeds clears the failure.
    beginCatchUp();
    endCatchUp(true);
    expect(isCaughtUp()).toBe(true);
  });

  it('a catch-up that finishes after the session ended does not advance the point', () => {
    beginCatchUp();
    sessionWentLive();
    sessionEnded();
    endCatchUp(true);
    expect(isCaughtUp()).toBe(false);
    expect(record).not.toHaveBeenCalled();
  });

  it('a dropped session stops the heartbeat until caught up again', () => {
    sessionWentLive();
    markCaughtUpIfIdle();
    record.mockClear();
    sessionEnded();
    recordIfCaughtUp();
    sessionWentLive();
    recordIfCaughtUp();
    expect(record).not.toHaveBeenCalled();
  });
});
