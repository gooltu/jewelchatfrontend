/**
 * The video editor's timeline: an ordered list of clips, each a range of one
 * source video. Every edit returns a new list (the editor keeps the old ones
 * for Undo), and the list becomes the native exporter's pieces as is.
 *
 * - Trim: move a clip's start or end within its source.
 * - Delete frames: split at the playhead (twice to isolate a range), then
 *   delete the clip in between.
 * - Add frames from another video: insert a clip of that file.
 */

export interface TimelineClip {
  /** Stable id for React keys and selection; never sent anywhere. */
  key: string;
  uri: string;
  /** Length of the whole source file. */
  sourceDurationMs: number;
  /** The used range of the source, in source time. */
  startMs: number;
  endMs: number;
}

/** Shortest clip an edit may leave (a split, a trim). */
export const MIN_CLIP_MS = 500;

let nextKey = 1;
export function newClipKey(): string {
  nextKey += 1;
  return `clip-${nextKey}`;
}

/** A whole source video as one clip. */
export function wholeClip(uri: string, durationMs: number): TimelineClip {
  return { key: newClipKey(), uri, sourceDurationMs: durationMs, startMs: 0, endMs: durationMs };
}

export function clipDuration(clip: TimelineClip): number {
  return Math.max(0, clip.endMs - clip.startMs);
}

export function totalDuration(clips: readonly TimelineClip[]): number {
  return clips.reduce((sum, clip) => sum + clipDuration(clip), 0);
}

/** Where `index` starts on the timeline. */
export function clipStartOnTimeline(clips: readonly TimelineClip[], index: number): number {
  return totalDuration(clips.slice(0, index));
}

/**
 * The clip under timeline position `positionMs`, and the matching source time
 * in it. The very end belongs to the last clip.
 */
export function locate(
  clips: readonly TimelineClip[],
  positionMs: number,
): { index: number; sourceMs: number } | null {
  if (clips.length === 0) return null;
  let start = 0;
  for (const [index, clip] of clips.entries()) {
    const length = clipDuration(clip);
    if (positionMs < start + length || index === clips.length - 1) {
      const offset = Math.min(Math.max(0, positionMs - start), length);
      return { index, sourceMs: clip.startMs + offset };
    }
    start += length;
  }
  return null;
}

/**
 * Splits clip `index` at source time `atSourceMs` into two clips. Null when
 * either half would be shorter than MIN_CLIP_MS.
 */
export function splitClip(
  clips: readonly TimelineClip[],
  index: number,
  atSourceMs: number,
): TimelineClip[] | null {
  const clip = clips[index];
  if (!clip) return null;
  if (atSourceMs - clip.startMs < MIN_CLIP_MS || clip.endMs - atSourceMs < MIN_CLIP_MS) return null;
  const first = { ...clip, endMs: atSourceMs };
  const second = { ...clip, key: newClipKey(), startMs: atSourceMs };
  return [...clips.slice(0, index), first, second, ...clips.slice(index + 1)];
}

/** Removes clip `index`. Null for the last clip left: there'd be no video. */
export function deleteClip(clips: readonly TimelineClip[], index: number): TimelineClip[] | null {
  if (clips.length <= 1 || !clips[index]) return null;
  return clips.filter((_, i) => i !== index);
}

/** Moves clip `index`'s start, keeping it in its source and at least MIN_CLIP_MS long. */
export function setClipStart(
  clips: readonly TimelineClip[],
  index: number,
  startMs: number,
): TimelineClip[] {
  const clip = clips[index];
  if (!clip) return [...clips];
  const latest = Math.max(0, clip.endMs - MIN_CLIP_MS);
  const next = { ...clip, startMs: Math.round(Math.min(Math.max(0, startMs), latest)) };
  return clips.map((c, i) => (i === index ? next : c));
}

/** Moves clip `index`'s end, keeping it in its source and at least MIN_CLIP_MS long. */
export function setClipEnd(
  clips: readonly TimelineClip[],
  index: number,
  endMs: number,
): TimelineClip[] {
  const clip = clips[index];
  if (!clip) return [...clips];
  const earliest = Math.min(clip.sourceDurationMs, clip.startMs + MIN_CLIP_MS);
  const next = {
    ...clip,
    endMs: Math.round(Math.max(earliest, Math.min(clip.sourceDurationMs, endMs))),
  };
  return clips.map((c, i) => (i === index ? next : c));
}

/** Inserts `clip` after `index` (-1 puts it first). */
export function insertClipAfter(
  clips: readonly TimelineClip[],
  index: number,
  clip: TimelineClip,
): TimelineClip[] {
  const at = Math.min(Math.max(index + 1, 0), clips.length);
  return [...clips.slice(0, at), clip, ...clips.slice(at)];
}

/** Moves clip `index` one place left (-1) or right (+1). */
export function moveClip(
  clips: readonly TimelineClip[],
  index: number,
  direction: -1 | 1,
): TimelineClip[] | null {
  const target = index + direction;
  if (!clips[index] || target < 0 || target >= clips.length) return null;
  const next = [...clips];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** True when the timeline is still the whole of one video: nothing to export. */
export function isUntouched(clips: readonly TimelineClip[], originalUri: string): boolean {
  if (clips.length !== 1) return false;
  const [clip] = clips;
  return clip.uri === originalUri && clip.startMs === 0 && clip.endMs >= clip.sourceDurationMs;
}

/** The exporter's pieces, in order. */
export function toSegments(
  clips: readonly TimelineClip[],
): { uri: string; startMs: number; endMs: number }[] {
  return clips.map(({ uri, startMs, endMs }) => ({ uri, startMs, endMs }));
}

/** "0:07.4" for a timeline position: the editor needs tenths to trim by. */
export function formatEditTime(ms: number): string {
  const tenths = Math.max(0, Math.round(ms / 100));
  const minutes = Math.floor(tenths / 600);
  const seconds = Math.floor((tenths % 600) / 10);
  return `${minutes}:${String(seconds).padStart(2, '0')}.${tenths % 10}`;
}
