import VideoEditor, { type ClipSegment, type ComposedVideo } from '../../modules/video-editor';
import { VIDEO_MAX_DIMENSION } from './mediaUploadService';

export type { ClipSegment, ComposedVideo };

/**
 * Whether this build has the native video editor (modules/video-editor). A
 * build from before it, Expo Go and Jest don't, so the Edit actions for
 * videos hide instead of failing.
 */
export const isVideoEditingAvailable = VideoEditor != null;

/**
 * Joins `segments` (pieces of one or more local videos, in order) into one
 * new MP4. Trimming is one piece, cutting a range out is two pieces of the
 * same video, and adding another video is a piece of that file. The result
 * is sized to the first piece, at most VIDEO_MAX_DIMENSION on its long side;
 * prepareVideoForUpload still compresses it before sending.
 */
export async function composeVideo(
  segments: ClipSegment[],
  onProgress?: (fraction: number) => void,
): Promise<ComposedVideo> {
  if (!VideoEditor) throw new Error('Video editing needs an app update.');
  const subscription = onProgress
    ? VideoEditor.addListener('onProgress', ({ progress }) => onProgress(progress))
    : null;
  try {
    return await VideoEditor.composeAsync(
      segments.map((s) => ({
        uri: s.uri,
        startMs: Math.round(s.startMs),
        endMs: Math.round(s.endMs),
      })),
      { maxDimension: VIDEO_MAX_DIMENSION },
    );
  } finally {
    subscription?.remove();
  }
}

export function cancelVideoCompose(): void {
  void VideoEditor?.cancelAsync();
}
