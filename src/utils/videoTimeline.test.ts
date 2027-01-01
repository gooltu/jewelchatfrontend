import {
  clipStartOnTimeline,
  deleteClip,
  formatEditTime,
  insertClipAfter,
  isUntouched,
  locate,
  MIN_CLIP_MS,
  moveClip,
  setClipEnd,
  setClipStart,
  splitClip,
  toSegments,
  totalDuration,
  wholeClip,
  type TimelineClip,
} from './videoTimeline';

const ranges = (clips: TimelineClip[] | null) =>
  clips?.map((c) => `${c.uri}:${c.startMs}-${c.endMs}`) ?? null;

describe('videoTimeline', () => {
  const a = wholeClip('a.mp4', 10_000);
  const b = wholeClip('b.mp4', 4_000);

  it('cuts a range out with two splits and a delete', () => {
    const once = splitClip([a], 0, 3_000)!;
    const twice = splitClip(once, 1, 5_000)!;
    const cut = deleteClip(twice, 1);

    expect(ranges(cut)).toEqual(['a.mp4:0-3000', 'a.mp4:5000-10000']);
    expect(totalDuration(cut!)).toBe(8_000);
    expect(new Set(twice.map((c) => c.key)).size).toBe(3);
  });

  it('refuses a split that leaves a piece under the minimum', () => {
    expect(splitClip([a], 0, MIN_CLIP_MS - 1)).toBeNull();
    expect(splitClip([a], 0, 10_000 - MIN_CLIP_MS + 1)).toBeNull();
    expect(splitClip([a], 3, 5_000)).toBeNull();
  });

  it('never deletes the last clip', () => {
    expect(deleteClip([a], 0)).toBeNull();
  });

  it('trims within the source and keeps the minimum length', () => {
    expect(ranges(setClipStart([a], 0, -50))).toEqual(['a.mp4:0-10000']);
    expect(ranges(setClipStart([a], 0, 9_900))).toEqual([`a.mp4:${10_000 - MIN_CLIP_MS}-10000`]);
    expect(ranges(setClipEnd([a], 0, 20_000))).toEqual(['a.mp4:0-10000']);
    const trimmed = setClipStart([a], 0, 2_000);
    expect(ranges(setClipEnd(trimmed, 0, 1_000))).toEqual([`a.mp4:2000-${2_000 + MIN_CLIP_MS}`]);
  });

  it('adds another video after the selected clip, and moves clips', () => {
    const halves = splitClip([a], 0, 5_000)!;
    const added = insertClipAfter(halves, 0, b);
    expect(ranges(added)).toEqual(['a.mp4:0-5000', 'b.mp4:0-4000', 'a.mp4:5000-10000']);
    expect(ranges(insertClipAfter([a], -1, b))).toEqual(['b.mp4:0-4000', 'a.mp4:0-10000']);
    expect(ranges(moveClip(added, 1, 1))).toEqual([
      'a.mp4:0-5000',
      'a.mp4:5000-10000',
      'b.mp4:0-4000',
    ]);
    expect(moveClip(added, 0, -1)).toBeNull();
  });

  it('maps a timeline position to a clip and its source time', () => {
    const clips = [setClipStart([a], 0, 2_000)[0], b];
    expect(locate(clips, 0)).toEqual({ index: 0, sourceMs: 2_000 });
    expect(locate(clips, 7_999)).toEqual({ index: 0, sourceMs: 9_999 });
    expect(locate(clips, 8_000)).toEqual({ index: 1, sourceMs: 0 });
    expect(locate(clips, 99_000)).toEqual({ index: 1, sourceMs: 4_000 });
    expect(clipStartOnTimeline(clips, 1)).toBe(8_000);
    expect(locate([], 0)).toBeNull();
  });

  it('knows when nothing was changed, and lists the export pieces', () => {
    expect(isUntouched([a], 'a.mp4')).toBe(true);
    expect(isUntouched(setClipEnd([a], 0, 9_000), 'a.mp4')).toBe(false);
    expect(toSegments([a, b])).toEqual([
      { uri: 'a.mp4', startMs: 0, endMs: 10_000 },
      { uri: 'b.mp4', startMs: 0, endMs: 4_000 },
    ]);
  });

  it('formats edit times with tenths', () => {
    expect(formatEditTime(0)).toBe('0:00.0');
    expect(formatEditTime(7_440)).toBe('0:07.4');
    expect(formatEditTime(65_050)).toBe('1:05.1');
  });
});
