import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  PanResponder,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
  type PanResponderInstance,
} from 'react-native';
import { Image } from 'expo-image';
import { useEventListener } from 'expo';
import { useVideoPlayer, VideoView, type VideoPlayer } from 'expo-video';
import * as ImagePicker from 'expo-image-picker';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Film,
  Pause,
  Play,
  Plus,
  Scissors,
  Trash2,
  Undo2,
  X,
  type LucideIcon,
} from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  radius,
  spacing,
  typography,
  useStyles,
  type ThemeColors,
} from '@components/design-system';
import { setTransientBackgroundExpected } from '@hooks/useAppState';
import { VIDEO_MAX_DURATION_MS, type PickedMedia } from '@media/mediaUploadService';
import { videoDurationMs, videoFrameAt } from '@media/videoFrames';
import { cancelVideoCompose, composeVideo, isVideoEditingAvailable } from '@media/videoEditing';
import type { RootScreenProps } from '@navigation/types';
import { saveEditedCopy } from '@services/mediaVisibilityService';
import { handBackToCompose, openComposeWithEdit } from './editHandBack';
import {
  clipDuration,
  clipStartOnTimeline,
  deleteClip,
  formatEditTime,
  insertClipAfter,
  isUntouched,
  moveClip,
  setClipEnd,
  setClipStart,
  splitClip,
  toSegments,
  totalDuration,
  wholeClip,
  type TimelineClip,
} from '../../../utils/videoTimeline';

const HANDLE_WIDTH = 18;

/** Seeks to `ms`. A plain function: the player is a hook's value, which a
 * component may not assign to directly. */
function seekPlayer(player: VideoPlayer, ms: number) {
  player.currentTime = ms / 1000;
}
const MIN_BLOCK_WIDTH = 52;

/**
 * Video editing, WhatsApp-style but with several clips: the timeline is a row
 * of clips (each a range of one video). Select a clip to trim it with the
 * handles below the preview; Split cuts the selected clip at the playhead
 * (split twice and delete the middle to remove some frames); Add video puts
 * part of another video after the selected clip; the arrows move a clip.
 * Done joins everything into one new MP4 (modules/video-editor), saves it
 * to the phone's gallery and opens the send preview for this chat
 * with it (or hands it back to the preview it came from).
 * The original file is never changed.
 */
export function VideoEditScreen({ navigation, route }: RootScreenProps<'VideoEdit'>) {
  const { sourceUri, chatRoomJid, isGroup, chatTitle, composeIndex } = route.params;
  const styles = useStyles(makeStyles);

  // Undo history: the last entry is the timeline shown. A drag edits a draft
  // and commits once, on release.
  const [history, setHistory] = useState<TimelineClip[][]>([]);
  const [draft, setDraft] = useState<TimelineClip[] | null>(null);
  const clips = draft ?? history[history.length - 1] ?? [];
  const [selected, setSelected] = useState(0);
  const [positionMs, setPositionMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState<number | null>(null);

  const player = useVideoPlayer(null, (p) => {
    p.timeUpdateEventInterval = 0.05;
    p.loop = false;
  });
  const loadedUri = useRef<string | null>(null);
  const pendingSeekMs = useRef<number | null>(null);

  // Handlers read the latest state through refs.
  const live = useRef({ clips, selected, playing });
  useLayoutEffect(() => {
    live.current = { clips, selected, playing };
  });

  const showClip = useCallback(
    async (clip: TimelineClip, sourceMs: number, play: boolean) => {
      setPositionMs(sourceMs);
      if (loadedUri.current !== clip.uri) {
        loadedUri.current = clip.uri;
        pendingSeekMs.current = sourceMs;
        await player.replaceAsync(clip.uri);
      }
      if (player.status === 'readyToPlay') {
        seekPlayer(player, sourceMs);
        pendingSeekMs.current = null;
      } else {
        pendingSeekMs.current = sourceMs;
      }
      if (play) player.play();
      else player.pause();
      setPlaying(play);
    },
    [player],
  );

  useEventListener(player, 'statusChange', ({ status }) => {
    // A damaged part of the file stops the player: show it as paused, not
    // stuck "playing" with a frozen frame.
    if (status === 'error') {
      setPlaying(false);
      loadedUri.current = null; // reload on the next play or seek
      return;
    }
    if (status === 'readyToPlay' && pendingSeekMs.current != null) {
      seekPlayer(player, pendingSeekMs.current);
      pendingSeekMs.current = null;
    }
  });

  // Plays the timeline: at the end of a clip, go on with the next one.
  useEventListener(player, 'timeUpdate', ({ currentTime }) => {
    const { clips: now, selected: index, playing: isPlaying } = live.current;
    const clip = now[index];
    if (!clip || pendingSeekMs.current != null) return;
    const ms = currentTime * 1000;
    setPositionMs(ms);
    if (!isPlaying || ms < clip.endMs - 40) return;
    const next = now[index + 1];
    if (next) {
      setSelected(index + 1);
      void showClip(next, next.startMs, true);
    } else {
      player.pause();
      setPlaying(false);
      setPositionMs(clip.endMs);
    }
  });

  // Load the source once.
  useEffect(() => {
    if (!isVideoEditingAvailable) return;
    let cancelled = false;
    void (async () => {
      const known = route.params.durationMs;
      const duration = known && known > 0 ? known : await videoDurationMs(sourceUri);
      if (cancelled) return;
      if (!duration) {
        Alert.alert("Couldn't open this video");
        navigation.goBack();
        return;
      }
      const first = wholeClip(sourceUri, duration);
      setHistory([[first]]);
      void showClip(first, 0, false);
    })();
    return () => {
      cancelled = true;
    };
    // Once per screen: the params don't change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const commit = (next: TimelineClip[], select = selected) => {
    setDraft(null);
    setHistory((prev) => [...prev, next]);
    const index = Math.min(Math.max(0, select), next.length - 1);
    setSelected(index);
    return index;
  };

  const selectClip = (index: number) => {
    const clip = clips[index];
    if (!clip) return;
    setSelected(index);
    void showClip(clip, clip.startMs, false);
  };

  const current = clips[selected];
  const inClip = current ? Math.min(Math.max(positionMs, current.startMs), current.endMs) : 0;
  const timelineMs = current
    ? clipStartOnTimeline(clips, selected) + (inClip - current.startMs)
    : 0;
  const total = totalDuration(clips);

  const togglePlay = () => {
    if (!current) return;
    if (playing) {
      player.pause();
      setPlaying(false);
      return;
    }
    const atEnd = inClip >= current.endMs - 40;
    const isLast = selected === clips.length - 1;
    if (atEnd && isLast) {
      // Start over from the first clip.
      setSelected(0);
      void showClip(clips[0], clips[0].startMs, true);
    } else if (atEnd) {
      setSelected(selected + 1);
      void showClip(clips[selected + 1], clips[selected + 1].startMs, true);
    } else {
      void showClip(current, inClip, true);
    }
  };

  const split = () => {
    if (!current) return;
    const next = splitClip(clips, selected, inClip);
    if (!next) {
      Alert.alert('Move the playhead', 'Each part has to be at least half a second long.');
      return;
    }
    // Select the part after the playhead, ready to trim or delete.
    const index = commit(next, selected + 1);
    void showClip(next[index], next[index].startMs, false);
  };

  const remove = () => {
    const next = deleteClip(clips, selected);
    if (!next) {
      Alert.alert('This is the only clip', 'A video needs at least one clip.');
      return;
    }
    const index = commit(next, Math.min(selected, next.length - 1));
    void showClip(next[index], next[index].startMs, false);
  };

  const move = (direction: -1 | 1) => {
    const next = moveClip(clips, selected, direction);
    if (next) commit(next, selected + direction);
  };

  const undo = () => {
    if (history.length <= 1) return;
    const previous = history[history.length - 2];
    setDraft(null);
    setHistory((prev) => prev.slice(0, -1));
    const index = Math.min(selected, previous.length - 1);
    setSelected(index);
    void showClip(previous[index], previous[index].startMs, false);
  };

  const addVideo = async () => {
    player.pause();
    setPlaying(false);
    setTransientBackgroundExpected(true);
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['videos'],
        allowsMultipleSelection: false,
        quality: 1,
      });
    } finally {
      setTransientBackgroundExpected(false);
    }
    if (result.canceled || !result.assets[0]) return;
    const asset = result.assets[0];
    const duration =
      asset.duration && asset.duration > 0
        ? Math.round(asset.duration)
        : await videoDurationMs(asset.uri);
    if (!duration) {
      Alert.alert("Couldn't read that video");
      return;
    }
    const clip = wholeClip(asset.uri, duration);
    const index = commit(insertClipAfter(clips, selected, clip), selected + 1);
    void showClip(clip, clip.startMs, false);
    if (index >= 0 && totalDuration(clips) + duration > VIDEO_MAX_DURATION_MS) {
      Alert.alert(
        'Trim to send',
        `Videos can be up to ${VIDEO_MAX_DURATION_MS / 1000} seconds. Trim the clips before sending.`,
      );
    }
  };

  // Trim handles: edit a draft while dragging, commit on release.
  const onTrim = (edge: 'start' | 'end', sourceMs: number, done: boolean) => {
    const base = history[history.length - 1] ?? [];
    const next =
      edge === 'start'
        ? setClipStart(base, selected, sourceMs)
        : setClipEnd(base, selected, sourceMs);
    const clip = next[selected];
    if (!clip) return;
    if (player.playing) {
      player.pause();
      setPlaying(false);
    }
    void showClip(clip, edge === 'start' ? clip.startMs : clip.endMs, false);
    if (done) commit(next);
    else setDraft(next);
  };

  /** Joins the clips into one MP4, or returns null (cancelled, or the error shown). */
  const exportVideo = async (): Promise<PickedMedia | null> => {
    setSaving(0);
    try {
      const video = await composeVideo(toSegments(clips), (fraction) => setSaving(fraction));
      return {
        uri: video.uri,
        width: video.width,
        height: video.height,
        type: 'video',
        mimeType: 'video/mp4',
        duration: video.durationMs,
        fileSize: video.sizeBytes,
        fileName: null,
        assetId: null,
      };
    } catch (error) {
      const code = (error as { code?: string }).code;
      if (code !== 'ERR_CANCELLED') {
        if (__DEV__) console.log('[VideoEditScreen] export failed:', error);
        Alert.alert("Couldn't save the video", 'Try again.');
      }
      return null;
    } finally {
      setSaving(null);
    }
  };

  // Done keeps the edit: the joined video goes to the phone's gallery, then
  // the send preview for this chat opens with it (the one it came from, or a
  // new one), where the user adds a caption and decides whether to send it.
  const done = async () => {
    if (clips.length === 0 || saving != null) return;
    player.pause();
    setPlaying(false);
    if (isUntouched(clips, sourceUri)) {
      navigation.goBack();
      return;
    }
    // The send preview only sends, so a video too long to send isn't kept.
    if (total > VIDEO_MAX_DURATION_MS) {
      Alert.alert(
        'Too long to send',
        `Videos can be up to ${VIDEO_MAX_DURATION_MS / 1000} seconds; this one is ${formatEditTime(total)}. Trim or delete some clips.`,
      );
      return;
    }
    const asset = await exportVideo();
    if (!asset) return;
    const savedToGallery = await saveEditedCopy(asset.uri, 'video');
    if (composeIndex != null) {
      handBackToCompose(navigation, composeIndex, asset, savedToGallery);
      return;
    }
    openComposeWithEdit(navigation, { chatRoomJid, isGroup, chatTitle }, asset, savedToGallery);
  };

  const cancel = () => {
    if (history.length > 1) {
      Alert.alert('Discard your edits?', undefined, [
        { text: 'Keep editing', style: 'cancel' },
        { text: 'Discard', style: 'destructive', onPress: () => navigation.goBack() },
      ]);
    } else {
      navigation.goBack();
    }
  };

  if (!isVideoEditingAvailable) {
    return (
      <SafeAreaView testID="video-edit.unavailable" style={styles.container}>
        <View style={styles.topBar}>
          <EditButton
            testID="video-edit.cancel"
            label="Close"
            icon={X}
            onPress={navigation.goBack}
          />
        </View>
        <View style={styles.center}>
          <Text style={[typography.bodyLg, styles.message]}>
            Video editing needs the latest version of the app.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView testID="video-edit" style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <EditButton testID="video-edit.cancel" label="Cancel" icon={X} onPress={cancel} />
        <View style={styles.titleBlock}>
          <Text style={[typography.labelLg, styles.title]}>Edit video</Text>
          <Text
            testID="video-edit.total"
            style={[
              typography.labelSm,
              total > VIDEO_MAX_DURATION_MS ? styles.tooLong : styles.dim,
            ]}
          >
            {formatEditTime(total)}
            {clips.length > 1 ? ` · ${clips.length} clips` : ''}
          </Text>
        </View>
        <EditButton
          testID="video-edit.done"
          label="Done"
          icon={Check}
          onPress={() => void done()}
          disabled={clips.length === 0 || saving != null}
        />
      </View>

      <Pressable testID="video-edit.preview" style={styles.preview} onPress={togglePlay}>
        <VideoView
          player={player}
          style={StyleSheet.absoluteFill}
          contentFit="contain"
          nativeControls={false}
        />
        {!playing && clips.length > 0 ? (
          <View testID="video-edit.play" style={styles.playBadge} pointerEvents="none">
            <Play size={28} color="#FFFFFF" fill="#FFFFFF" />
          </View>
        ) : null}
        {clips.length === 0 ? <ActivityIndicator size="large" color="#FFFFFF" /> : null}
      </Pressable>

      <View style={styles.timeRow}>
        <Pressable
          testID="video-edit.toggle"
          accessibilityRole="button"
          accessibilityLabel={playing ? 'Pause' : 'Play'}
          onPress={togglePlay}
          hitSlop={8}
        >
          {playing ? <Pause size={20} color="#FFFFFF" /> : <Play size={20} color="#FFFFFF" />}
        </Pressable>
        <Text testID="video-edit.time" style={[typography.labelSm, styles.dim]}>
          {formatEditTime(timelineMs)} / {formatEditTime(total)}
        </Text>
      </View>

      {current ? (
        <TrimBar key={current.key} clip={current} positionMs={inClip} onChange={onTrim} />
      ) : null}

      <View style={styles.clipsRow}>
        <EditButton
          testID="video-edit.move-left"
          label="Move left"
          icon={ChevronLeft}
          onPress={() => move(-1)}
          disabled={selected <= 0}
          compact
        />
        <ClipStrip clips={clips} selected={selected} onSelect={selectClip} />
        <EditButton
          testID="video-edit.move-right"
          label="Move right"
          icon={ChevronRight}
          onPress={() => move(1)}
          disabled={selected >= clips.length - 1}
          compact
        />
      </View>

      <View style={styles.toolbar}>
        <EditButton
          testID="video-edit.split"
          label="Split"
          icon={Scissors}
          onPress={split}
          disabled={!current}
        />
        <EditButton
          testID="video-edit.delete"
          label="Delete clip"
          icon={Trash2}
          onPress={remove}
          disabled={clips.length <= 1}
        />
        <EditButton
          testID="video-edit.add"
          label="Add video"
          icon={Plus}
          onPress={() => void addVideo()}
        />
        <EditButton
          testID="video-edit.undo"
          label="Undo"
          icon={Undo2}
          onPress={undo}
          disabled={history.length <= 1}
        />
      </View>

      {saving != null ? (
        <View testID="video-edit.saving" style={styles.savingOverlay}>
          <ActivityIndicator size="large" color="#FFFFFF" />
          <Text style={[typography.bodyLg, styles.message]}>
            Saving video… {Math.round(saving * 100)}%
          </Text>
          <Pressable
            testID="video-edit.saving.cancel"
            accessibilityRole="button"
            onPress={cancelVideoCompose}
            style={styles.savingCancel}
          >
            <Text style={[typography.labelLg, styles.message]}>Cancel</Text>
          </Pressable>
        </View>
      ) : null}
    </SafeAreaView>
  );
}

/**
 * The selected clip's whole source as a bar: the used range between two
 * handles, the rest dimmed, and the playhead. Dragging a handle trims.
 */
function TrimBar({
  clip,
  positionMs,
  onChange,
}: {
  clip: TimelineClip;
  positionMs: number;
  onChange: (edge: 'start' | 'end', sourceMs: number, done: boolean) => void;
}) {
  const styles = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const latest = useRef({ clip, width, onChange });
  useLayoutEffect(() => {
    latest.current = { clip, width, onChange };
  });
  const [responders, setResponders] = useState<Record<
    'start' | 'end',
    PanResponderInstance
  > | null>(null);
  useEffect(() => {
    let from = 0;
    const make = (edge: 'start' | 'end') => {
      const valueAt = (dx: number) => {
        const { clip: c, width: w } = latest.current;
        return from + (dx / Math.max(1, w - HANDLE_WIDTH * 2)) * c.sourceDurationMs;
      };
      return PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: () => {
          const { clip: c } = latest.current;
          from = edge === 'start' ? c.startMs : c.endMs;
        },
        onPanResponderMove: (_, g) => latest.current.onChange(edge, valueAt(g.dx), false),
        onPanResponderRelease: (_, g) => latest.current.onChange(edge, valueAt(g.dx), true),
        onPanResponderTerminate: (_, g) => latest.current.onChange(edge, valueAt(g.dx), true),
      });
    };
    setResponders({ start: make('start'), end: make('end') });
  }, []);

  const track = Math.max(0, width - HANDLE_WIDTH * 2);
  const at = (ms: number) => HANDLE_WIDTH + (ms / Math.max(1, clip.sourceDurationMs)) * track;
  const left = at(clip.startMs);
  const right = at(clip.endMs);

  return (
    <View style={styles.trimWrap}>
      <View
        testID="video-edit.trim"
        style={styles.trimBar}
        onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
      >
        <View style={[styles.trimRange, { left, width: Math.max(0, right - left) }]} />
        <View style={[styles.playhead, { left: at(positionMs) - 1 }]} pointerEvents="none" />
        <View
          testID="video-edit.trim.start"
          accessibilityLabel="Trim start"
          style={[styles.handle, { left: left - HANDLE_WIDTH }]}
          {...responders?.start.panHandlers}
        />
        <View
          testID="video-edit.trim.end"
          accessibilityLabel="Trim end"
          style={[styles.handle, { left: right }]}
          {...responders?.end.panHandlers}
        />
      </View>
      <View style={styles.trimLabels}>
        <Text testID="video-edit.trim.start-time" style={[typography.labelSm, styles.dim]}>
          {formatEditTime(clip.startMs)}
        </Text>
        <Text testID="video-edit.trim.length" style={[typography.labelSm, styles.title]}>
          {formatEditTime(clipDuration(clip))}
        </Text>
        <Text testID="video-edit.trim.end-time" style={[typography.labelSm, styles.dim]}>
          {formatEditTime(clip.endMs)}
        </Text>
      </View>
    </View>
  );
}

/** The clips in order, sized by length; tap one to select it. */
function ClipStrip({
  clips,
  selected,
  onSelect,
}: {
  clips: TimelineClip[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const styles = useStyles(makeStyles);
  const [width, setWidth] = useState(0);
  const total = Math.max(1, totalDuration(clips));
  const gaps = spacing.xs * Math.max(0, clips.length - 1);
  return (
    <ScrollView
      testID="video-edit.clips"
      horizontal
      showsHorizontalScrollIndicator={false}
      style={styles.strip}
      contentContainerStyle={styles.stripContent}
      onLayout={(e: LayoutChangeEvent) => setWidth(e.nativeEvent.layout.width)}
    >
      {clips.map((clip, index) => (
        <Pressable
          key={clip.key}
          testID={`video-edit.clip.${index}`}
          accessibilityRole="button"
          accessibilityLabel={`Clip ${index + 1}, ${formatEditTime(clipDuration(clip))}`}
          accessibilityState={{ selected: index === selected }}
          onPress={() => onSelect(index)}
          style={[
            styles.block,
            {
              width: Math.max(MIN_BLOCK_WIDTH, ((width - gaps) * clipDuration(clip)) / total),
            },
            index === selected && styles.blockSelected,
          ]}
        >
          <ClipFrame uri={clip.uri} atMs={clip.startMs} />
          <Text style={[typography.labelSm, styles.blockLabel]} numberOfLines={1}>
            {formatEditTime(clipDuration(clip))}
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

function ClipFrame({ uri, atMs }: { uri: string; atMs: number }) {
  const styles = useStyles(makeStyles);
  const [frame, setFrame] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    void videoFrameAt(uri, atMs).then((result) => {
      if (!cancelled) setFrame(result);
    });
    return () => {
      cancelled = true;
    };
  }, [uri, atMs]);
  return frame ? (
    <Image source={{ uri: frame }} style={StyleSheet.absoluteFill} contentFit="cover" />
  ) : (
    <View style={styles.blockEmpty}>
      <Film size={18} color="#FFFFFF" />
    </View>
  );
}

function EditButton({
  testID,
  label,
  icon: Icon,
  onPress,
  disabled,
  compact,
}: {
  testID: string;
  label: string;
  icon: LucideIcon;
  onPress: () => void;
  disabled?: boolean;
  compact?: boolean;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!disabled }}
      onPress={onPress}
      disabled={disabled}
      hitSlop={8}
      style={[compact ? styles.compactButton : styles.button, disabled && styles.buttonDisabled]}
    >
      <Icon size={22} color="#FFFFFF" />
      {compact ? null : <Text style={[typography.labelSm, styles.buttonLabel]}>{label}</Text>}
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'space-between',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
    },
    titleBlock: { alignItems: 'center' },
    title: { color: '#FFFFFF' },
    dim: { color: 'rgba(255,255,255,0.7)' },
    tooLong: { color: colors.error },
    center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.lg },
    message: { color: '#FFFFFF', textAlign: 'center', marginTop: spacing.md },
    preview: { flex: 1, alignItems: 'center', justifyContent: 'center' },
    playBadge: {
      width: 56,
      height: 56,
      borderRadius: 28,
      backgroundColor: 'rgba(0,0,0,0.45)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    timeRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.lg,
      paddingTop: spacing.sm,
    },
    trimWrap: { paddingHorizontal: spacing.lg, paddingTop: spacing.sm },
    trimBar: {
      height: 44,
      borderRadius: radius.sm,
      backgroundColor: 'rgba(255,255,255,0.12)',
    },
    trimRange: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      backgroundColor: 'rgba(255,255,255,0.28)',
      borderTopWidth: 2,
      borderBottomWidth: 2,
      borderColor: colors.primary,
    },
    playhead: { position: 'absolute', top: 0, bottom: 0, width: 2, backgroundColor: '#FFFFFF' },
    handle: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      width: HANDLE_WIDTH,
      borderRadius: radius.sm,
      backgroundColor: colors.primary,
    },
    trimLabels: {
      flexDirection: 'row',
      justifyContent: 'space-between',
      paddingTop: spacing.xs,
    },
    clipsRow: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.sm,
      paddingTop: spacing.md,
    },
    strip: { flex: 1 },
    stripContent: { gap: spacing.xs, alignItems: 'center' },
    block: {
      height: 52,
      borderRadius: radius.sm,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: 'transparent',
      justifyContent: 'flex-end',
      backgroundColor: 'rgba(255,255,255,0.12)',
    },
    blockSelected: { borderColor: colors.primary },
    blockEmpty: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
    blockLabel: {
      color: '#FFFFFF',
      backgroundColor: 'rgba(0,0,0,0.5)',
      paddingHorizontal: 4,
      alignSelf: 'flex-start',
    },
    toolbar: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingVertical: spacing.md,
    },
    button: { alignItems: 'center', minWidth: 64, padding: spacing.xs },
    compactButton: { padding: spacing.xs },
    buttonDisabled: { opacity: 0.35 },
    buttonLabel: { color: '#FFFFFF', marginTop: spacing.xs },
    savingOverlay: {
      ...StyleSheet.absoluteFill,
      backgroundColor: 'rgba(0,0,0,0.8)',
      alignItems: 'center',
      justifyContent: 'center',
    },
    savingCancel: { marginTop: spacing.lg, padding: spacing.sm },
  });
