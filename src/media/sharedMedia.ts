import { Directory, File, Paths } from 'expo-file-system';
import { ImageManipulator } from 'expo-image-manipulator';
import { createVideoPlayer, type VideoPlayer } from 'expo-video';
import type { PickedMedia } from './mediaUploadService';

/**
 * Photos and videos shared into JewelChat from another app (Android share
 * sheet, via expo-sharing). expo-sharing copies each shared file into its
 * own cache folder and deletes that whole folder on clearSharedPayloads(),
 * so stageSharedFile copies it into ours first. The staged copy is then
 * turned into the same PickedMedia shape the gallery picker produces, so it
 * goes through checkMediaCaps / prepareImageForUpload / prepareVideoForUpload
 * unchanged.
 */

/** Route-param-safe description of one staged shared file. */
export interface SharedMediaItem {
  /** file:// URI of our staged copy (cache directory). */
  uri: string;
  kind: 'image' | 'video';
  mimeType: string | null;
  sizeBytes: number | null;
}

function stagingDir(): Directory {
  const dir = new Directory(Paths.cache, 'incomingShares');
  dir.create({ intermediates: true, idempotent: true });
  return dir;
}

/**
 * Android's resolver returns java.io.File.toURI() strings, `file:/data/...`
 * (one slash). expo-file-system wants `file:///data/...`.
 */
export function normalizeSharedUri(uri: string): string {
  if (uri.startsWith('file:/') && !uri.startsWith('file://')) return `file:///${uri.slice('file:/'.length)}`;
  if (uri.startsWith('/')) return `file://${uri}`;
  return uri;
}

function extensionFor(uri: string, mimeType: string | null, kind: SharedMediaItem['kind']): string {
  const fromUri = /\.([a-zA-Z0-9]{1,5})(?:\?.*)?$/.exec(uri)?.[1];
  if (fromUri) return fromUri.toLowerCase();
  const fromMime = mimeType?.split('/')[1]?.split(';')[0];
  if (fromMime && /^[a-z0-9]{1,5}$/.test(fromMime)) return fromMime === 'jpeg' ? 'jpg' : fromMime;
  return kind === 'video' ? 'mp4' : 'jpg';
}

/** Copies one shared file out of expo-sharing's cache folder into ours. */
export async function stageSharedFile(
  contentUri: string,
  kind: SharedMediaItem['kind'],
  mimeType: string | null,
): Promise<SharedMediaItem> {
  const sourceUri = normalizeSharedUri(contentUri);
  const name = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${extensionFor(sourceUri, mimeType, kind)}`;
  const dest = new File(stagingDir(), name);
  await new File(sourceUri).copy(dest);
  return { uri: dest.uri, kind, mimeType, sizeBytes: dest.size };
}

/** Best-effort removal of staged copies once they're sent or the share is cancelled. */
export function discardStagedFiles(items: SharedMediaItem[]): void {
  for (const item of items) {
    try {
      const file = new File(item.uri);
      if (file.exists) file.delete();
    } catch {
      // Cache directory: the OS clears anything left over.
    }
  }
}

/**
 * Copy of a staged video for one send. prepareVideoForUpload *moves* its
 * source into pendingUploads, and a share to several chats needs one file
 * per message row.
 */
export async function copyStagedFile(item: SharedMediaItem): Promise<string> {
  const source = new File(item.uri);
  const dest = new File(stagingDir(), `${Date.now()}-${Math.random().toString(36).slice(2, 8)}-${source.name}`);
  await source.copy(dest);
  return dest.uri;
}

function waitUntilLoaded(player: VideoPlayer, timeoutMs = 5_000): Promise<void> {
  if (player.status === 'readyToPlay' || player.status === 'error') return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      subscription.remove();
      resolve();
    };
    const timer = setTimeout(done, timeoutMs);
    const subscription = player.addListener('statusChange', ({ status }) => {
      if (status === 'readyToPlay' || status === 'error') done();
    });
  });
}

/**
 * Builds the picker-shaped asset the upload pipeline expects. The share
 * intent carries no dimensions or duration, so they're read from the file:
 * an image is decoded once by expo-image-manipulator, a video is loaded into
 * an expo-video player. A video whose duration can't be read gets null,
 * which checkMediaCaps treats like a picker asset without one (size cap only).
 */
export async function toPickedMedia(item: SharedMediaItem, uri: string = item.uri): Promise<PickedMedia> {
  if (item.kind === 'image') {
    const image = await ImageManipulator.manipulate(uri).renderAsync();
    return {
      uri,
      width: image.width,
      height: image.height,
      type: 'image',
      mimeType: item.mimeType ?? undefined,
      fileSize: item.sizeBytes ?? undefined,
    };
  }

  const player = createVideoPlayer(uri);
  try {
    await waitUntilLoaded(player);
    const size = player.videoTrack?.size;
    return {
      uri,
      width: size?.width ?? 0,
      height: size?.height ?? 0,
      type: 'video',
      // expo-video reports seconds; the picker (and checkMediaCaps) use ms.
      duration: player.duration > 0 ? Math.round(player.duration * 1000) : null,
      mimeType: item.mimeType ?? undefined,
      fileSize: item.sizeBytes ?? undefined,
    };
  } finally {
    player.release();
  }
}
