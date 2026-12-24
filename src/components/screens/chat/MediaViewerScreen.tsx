import { useMemo } from 'react';
import { X } from 'lucide-react-native';
import {
  type ImageSourcePropType,
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useStyles, type ThemeColors, spacing, typography } from '@components/design-system';
import { useViewedMediaUri, type ViewedMedia } from '@hooks/useViewedMediaUri';
import { useAvatarSource } from '@hooks/useAvatarSource';
import type { RootScreenProps } from '@navigation/types';

const MAX_SCALE = 4;
const DISMISS_THRESHOLD = 120;

/**
 * One unified full-screen modal route (navigation/types.ts's RootStackParamList),
 * branching internally on `kind` rather than two separate screens — the
 * route param carries the S3 key/thumbnailKey, not a resolved URI
 * (durable/serializable). Opening this screen is what downloads a received
 * photo/video (useViewedMediaUri); bubbles never download them on their
 * own. Video never autoplays inline in the message list, only here.
 * `avatar` reuses the image viewer for a profile picture.
 */
export function MediaViewerScreen({ route, navigation }: RootScreenProps<'MediaViewer'>) {
  const { params } = route;
  const styles = useStyles(makeStyles);

  return (
    <View style={styles.container}>
      {params.kind === 'image' ? (
        <MediaImageViewer mediaKey={params.key} onDismiss={navigation.goBack} />
      ) : params.kind === 'avatar' ? (
        <AvatarImageViewer jid={params.jid} onDismiss={navigation.goBack} />
      ) : (
        <VideoViewer mediaKey={params.key} onDismiss={navigation.goBack} />
      )}
      <SafeAreaView style={styles.topBar} edges={['top']} pointerEvents="box-none">
        <Pressable
          testID="media-viewer.close"
          onPress={navigation.goBack}
          hitSlop={12}
          style={styles.closeButton}
        >
          <X size={24} strokeWidth={2} color="#FFFFFF" />
        </Pressable>
        {params.kind === 'avatar' ? (
          <Text testID="media-viewer.title" style={styles.title} numberOfLines={1}>
            {params.title}
          </Text>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

function MediaImageViewer({ mediaKey, onDismiss }: { mediaKey: string; onDismiss: () => void }) {
  const media = useViewedMediaUri(mediaKey, 'image');
  if (media.error) return <DownloadError media={media} kind="image" />;
  return <ImageViewer uri={media.uri} onDismiss={onDismiss} />;
}

/**
 * Shows the small list-size copy (already on disk, since the row only offers
 * this once it is) until the full photo is downloaded, then the full photo.
 */
function AvatarImageViewer({ jid, onDismiss }: { jid: string; onDismiss: () => void }) {
  const full = useAvatarSource(jid, undefined, 'full');
  const thumb = useAvatarSource(jid);
  return <ImageViewer uri={uriOf(full) ?? uriOf(thumb) ?? null} onDismiss={onDismiss} />;
}

function uriOf(source: ImageSourcePropType | undefined): string | undefined {
  return source && typeof source === 'object' && 'uri' in source ? source.uri : undefined;
}

/** Pinch-to-zoom + pan-while-zoomed, swipe-down-to-dismiss when at rest (scale ~1). */
function ImageViewer({
  uri,
  onDismiss,
}: {
  uri: string | null | undefined;
  onDismiss: () => void;
}) {
  const styles = useStyles(makeStyles);
  const { width, height } = useWindowDimensions();

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onUpdate((e) => {
          scale.set(Math.min(MAX_SCALE, Math.max(1, savedScale.get() * e.scale)));
        })
        .onEnd(() => {
          savedScale.set(scale.get());
          if (scale.get() === 1) {
            translateX.set(withSpring(0));
            translateY.set(withSpring(0));
            savedTranslateX.set(0);
            savedTranslateY.set(0);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const pan = useMemo(
    () =>
      Gesture.Pan()
        .onUpdate((e) => {
          if (scale.get() > 1) {
            translateX.set(savedTranslateX.get() + e.translationX);
            translateY.set(savedTranslateY.get() + e.translationY);
          } else {
            translateY.set(e.translationY);
          }
        })
        .onEnd((e) => {
          if (scale.get() > 1) {
            savedTranslateX.set(translateX.get());
            savedTranslateY.set(translateY.get());
            return;
          }
          if (Math.abs(e.translationY) > DISMISS_THRESHOLD || Math.abs(e.velocityY) > 800) {
            runOnJS(onDismiss)();
            return;
          }
          translateY.set(withSpring(0));
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onDismiss],
  );

  const composed = useMemo(() => Gesture.Simultaneous(pinch, pan), [pinch, pan]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.get() },
      { translateY: translateY.get() },
      { scale: scale.get() },
    ],
  }));

  return (
    <GestureDetector gesture={composed}>
      <Animated.View style={[styles.flexFill, animatedStyle]}>
        <Image
          source={uri ? { uri } : undefined}
          style={{ width, height }}
          contentFit="contain"
          placeholder={null}
        />
        {uri ? null : <DownloadingIndicator />}
      </Animated.View>
    </GestureDetector>
  );
}

/** Native play/pause/seek/mute via VideoView's built-in controls — no custom scrubber needed. */
function VideoViewer({ mediaKey, onDismiss }: { mediaKey: string; onDismiss: () => void }) {
  void onDismiss;
  const styles = useStyles(makeStyles);
  const media = useViewedMediaUri(mediaKey, 'video');
  const { uri } = media;
  const player = useVideoPlayer(uri, (p) => {
    p.play();
  });

  if (media.error) return <DownloadError media={media} kind="video" />;
  return (
    <View style={styles.flexFill}>
      <VideoView style={styles.flexFill} player={player} nativeControls contentFit="contain" />
      {uri ? null : <DownloadingIndicator />}
    </View>
  );
}

/**
 * Replaces the spinner when the download can't finish. Expired media is
 * final (S3 deletes chat media after a while); any other
 * failure offers a retry.
 */
function DownloadError({ media, kind }: { media: ViewedMedia; kind: 'image' | 'video' }) {
  const styles = useStyles(makeStyles);
  const noun = kind === 'image' ? 'photo' : 'video';
  const expired = media.error === 'expired';
  return (
    <View testID={expired ? 'media-viewer.expired' : 'media-viewer.error'} style={styles.errorWrap}>
      <Text style={styles.errorTitle}>
        {expired ? `This ${noun} has expired` : `Couldn't download this ${noun}`}
      </Text>
      <Text style={styles.errorBody}>
        {expired
          ? 'It is no longer available. Ask the sender to send it again.'
          : 'Check your connection and try again.'}
      </Text>
      {expired ? null : (
        <Pressable
          testID="media-viewer.retry"
          onPress={media.retry}
          hitSlop={8}
          style={styles.retryButton}
        >
          <Text style={styles.retryText}>Try again</Text>
        </Pressable>
      )}
    </View>
  );
}

function DownloadingIndicator() {
  return (
    <View
      testID="media-viewer.downloading"
      style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }]}
      pointerEvents="none"
    >
      <ActivityIndicator size="large" color="#FFFFFF" />
    </View>
  );
}

const makeStyles = (_colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    flexFill: { flex: 1 },
    topBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
    },
    title: { ...typography.headlineMd, flex: 1, color: '#FFFFFF', marginRight: spacing.md },
    errorWrap: {
      flex: 1,
      alignItems: 'center',
      justifyContent: 'center',
      paddingHorizontal: spacing.xl,
    },
    errorTitle: { ...typography.headlineMd, color: '#FFFFFF', textAlign: 'center' },
    errorBody: {
      ...typography.bodyMd,
      color: 'rgba(255,255,255,0.75)',
      textAlign: 'center',
      marginTop: spacing.sm,
    },
    retryButton: {
      marginTop: spacing.lg,
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.sm,
      borderRadius: 20,
      borderWidth: 1,
      borderColor: 'rgba(255,255,255,0.6)',
    },
    retryText: { ...typography.labelLg, color: '#FFFFFF' },
    closeButton: {
      margin: spacing.sm,
      width: 40,
      height: 40,
      borderRadius: 20,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.4)',
    },
  });
