import { createVideoPlayer } from 'expo-video';
import { ImageManipulator, SaveFormat } from 'expo-image-manipulator';
import { waitUntilLoaded } from './mediaUploadService';

/**
 * Small helpers for the video editor: a local video's length, and still
 * frames for its timeline. Each opens its own short-lived player. They run
 * one at a time (a chain), since a phone has few hardware decoders, and frames
 * are cached for the run by file + time.
 */

let chain: Promise<unknown> = Promise.resolve();
function oneAtATime<T>(task: () => Promise<T>): Promise<T> {
  const run = chain.then(task, task);
  chain = run.catch(() => undefined);
  return run;
}

/** Length of a local video in ms, or null when it can't be read. */
export function videoDurationMs(uri: string): Promise<number | null> {
  return oneAtATime(async () => {
    const player = createVideoPlayer(uri);
    try {
      await waitUntilLoaded(player);
      return player.duration > 0 ? Math.round(player.duration * 1000) : null;
    } finally {
      player.release();
    }
  });
}

const frames = new Map<string, Promise<string | null>>();

/** A small JPEG of the frame at `atMs` (file:// URI), or null. */
export function videoFrameAt(uri: string, atMs: number): Promise<string | null> {
  const key = `${uri}@${Math.round(atMs / 100)}`;
  let frame = frames.get(key);
  if (!frame) {
    frame = oneAtATime(async () => {
      const player = createVideoPlayer(uri);
      try {
        await waitUntilLoaded(player);
        const [thumbnail] = await player.generateThumbnailsAsync([atMs / 1000], { maxWidth: 160 });
        if (!thumbnail) return null;
        // The thumbnail is a native image ref tied to the player; save a file
        // so it outlives the player.
        const rendered = await ImageManipulator.manipulate(thumbnail).renderAsync();
        const saved = await rendered.saveAsync({ format: SaveFormat.JPEG, compress: 0.6 });
        return saved.uri;
      } catch {
        return null;
      } finally {
        player.release();
      }
    });
    frames.set(key, frame);
  }
  return frame;
}
