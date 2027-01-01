import { requireOptionalNativeModule, type NativeModule } from 'expo';

/** One piece of the output: `uri` from `startMs` to `endMs`. */
export interface ClipSegment {
  uri: string;
  startMs: number;
  endMs: number;
}

export interface ComposedVideo {
  /** file:// URI of the new MP4 (H.264 + AAC) in the app's cache. */
  uri: string;
  durationMs: number;
  width: number;
  height: number;
  sizeBytes: number;
}

type VideoEditorEvents = {
  onProgress: (event: { progress: number }) => void;
};

declare class VideoEditorNativeModule extends NativeModule<VideoEditorEvents> {
  composeAsync(segments: ClipSegment[], options: { maxDimension: number }): Promise<ComposedVideo>;
  cancelAsync(): Promise<void>;
}

/** Null in Expo Go, in Jest, and in a build made before this module existed. */
export default requireOptionalNativeModule<VideoEditorNativeModule>('VideoEditor');
