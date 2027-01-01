import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { X } from 'lucide-react-native';
import {
  type ImageSourcePropType,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  ActivityIndicator,
  FlatList,
  Pressable,
  ScrollView,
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
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  ButtonGhost,
  useStyles,
  type ThemeColors,
  spacing,
  typography,
} from '@components/design-system';
import { useViewedMediaUri, type ViewedMedia } from '@hooks/useViewedMediaUri';
import { useAvatarSource } from '@hooks/useAvatarSource';
import { useMessagesByIds } from '@hooks/useMessagesByIds';
import { useDisplayName } from '@hooks/useDisplayName';
import { useCachedMediaUri } from '@hooks/useCachedMediaUri';
import { isVideoEditingAvailable } from '@media/videoEditing';
import { useAppSelector } from '@store/hooks';
import { MSG_TYPE } from '@app-types/chat';
import type { RootScreenProps, RootStackParamList } from '@navigation/types';

const MAX_SCALE = 4;
const DISMISS_THRESHOLD = 120;
/** The photo/video is at most this share of the screen's height. */
const MEDIA_MAX_HEIGHT_FRACTION = 0.8;
/** The top bar's height under the status bar: 40 px buttons + their margins. */
const TOP_BAR_HEIGHT = 40 + spacing.sm * 2;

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

  if (params.kind === 'messages') {
    return <MessagesViewer params={params} navigation={navigation} />;
  }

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

function MediaImageViewer({
  mediaKey,
  onDismiss,
  onZoomChange,
  aspect,
  caption,
}: {
  mediaKey: string;
  onDismiss: () => void;
  onZoomChange?: (zoomed: boolean) => void;
  /** Width ÷ height when known (our own sends); otherwise read from the file. */
  aspect?: number;
  caption?: string | null;
}) {
  const media = useViewedMediaUri(mediaKey, 'image');
  if (media.error) return <DownloadError media={media} kind="image" />;
  return (
    <ImageViewer
      uri={media.uri}
      onDismiss={onDismiss}
      onZoomChange={onZoomChange}
      aspect={aspect}
      caption={caption}
    />
  );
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

/**
 * Pinch-to-zoom + pan-while-zoomed, swipe-down-to-dismiss when at rest (scale ~1).
 * Inside MessagesViewer's left/right pager (`onZoomChange` given), a pan at
 * rest that starts sideways is left to the pager, and the pager stops
 * scrolling while zoomed in.
 */
function ImageViewer({
  uri,
  onDismiss,
  onZoomChange,
  aspect,
  caption,
}: {
  uri: string | null | undefined;
  onDismiss: () => void;
  onZoomChange?: (zoomed: boolean) => void;
  aspect?: number;
  caption?: string | null;
}) {
  const styles = useStyles(makeStyles);
  const [loadedAspect, setLoadedAspect] = useState<number | undefined>(undefined);
  // The page scrolls (photo + a long caption are taller than the screen):
  // vertical drags at rest then scroll it instead of swiping the photo away.
  const [scrollable, setScrollable] = useState(false);

  const scale = useSharedValue(1);
  const savedScale = useSharedValue(1);
  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const savedTranslateX = useSharedValue(0);
  const savedTranslateY = useSharedValue(0);

  const [zoomed, setZoomed] = useState(false);
  const reportZoom = useCallback(
    (next: boolean) => {
      setZoomed(next);
      onZoomChange?.(next);
    },
    [onZoomChange],
  );

  const pinch = useMemo(
    () =>
      Gesture.Pinch()
        .onUpdate((e) => {
          scale.set(Math.min(MAX_SCALE, Math.max(1, savedScale.get() * e.scale)));
        })
        .onEnd(() => {
          savedScale.set(scale.get());
          runOnJS(reportZoom)(scale.get() > 1);
          if (scale.get() === 1) {
            translateX.set(withSpring(0));
            translateY.set(withSpring(0));
            savedTranslateX.set(0);
            savedTranslateY.set(0);
          }
        }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [reportZoom],
  );

  const pan = useMemo(
    () => {
      const base = Gesture.Pan();
      // At rest in the pager, sideways drags belong to the pager.
      const configured =
        onZoomChange && !zoomed ? base.failOffsetX([-15, 15]).activeOffsetY([-10, 10]) : base;
      return configured
        .enabled(zoomed || !scrollable)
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
        });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [onDismiss, zoomed, onZoomChange, scrollable],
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
    <View style={styles.flexFill}>
      <MediaStage
        aspect={aspect ?? loadedAspect}
        caption={caption}
        scrollEnabled={!zoomed}
        onScrollableChange={setScrollable}
      >
        {(box) => (
          <GestureDetector gesture={composed}>
            <Animated.View style={[box, animatedStyle]}>
              <Image
                source={uri ? { uri } : undefined}
                style={box}
                contentFit="contain"
                placeholder={null}
                onLoad={(e) => {
                  const { width: w, height: h } = e.source;
                  if (w > 0 && h > 0) setLoadedAspect(w / h);
                }}
              />
            </Animated.View>
          </GestureDetector>
        )}
      </MediaStage>
      {uri ? null : <DownloadingIndicator />}
    </View>
  );
}

/** The media box's size: the screen's width and at most 80% of its height,
 * keeping the media's shape (the whole picture, no cropping). Until the shape
 * is known it is the whole 80% box, with the media fitted inside. */
function fitMediaBox(
  aspect: number | undefined,
  width: number,
  maxHeight: number,
): { width: number; height: number } {
  if (!aspect || !Number.isFinite(aspect) || aspect <= 0) return { width, height: maxHeight };
  return width / aspect <= maxHeight
    ? { width, height: width / aspect }
    : { width: maxHeight * aspect, height: maxHeight };
}

/**
 * One photo/video page: the media box (see fitMediaBox) with the whole
 * caption right under it, centered together in the space below the top bar.
 * When they're taller than the screen (a long caption), the page scrolls,
 * starting with the photo under the top bar.
 */
function MediaStage({
  aspect,
  caption,
  scrollEnabled = true,
  onScrollableChange,
  children,
}: {
  aspect?: number;
  caption?: string | null;
  /** Off while the photo is zoomed in, so drags pan the photo. */
  scrollEnabled?: boolean;
  onScrollableChange?: (scrollable: boolean) => void;
  children: (box: { width: number; height: number }) => ReactNode;
}) {
  const styles = useStyles(makeStyles);
  const { width, height } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const box = fitMediaBox(aspect, width, height * MEDIA_MAX_HEIGHT_FRACTION);

  return (
    <ScrollView
      testID="media-viewer.page-scroll"
      style={styles.flexFill}
      scrollEnabled={scrollEnabled}
      showsVerticalScrollIndicator={false}
      contentContainerStyle={[
        styles.stageContent,
        {
          minHeight: height,
          paddingTop: insets.top + TOP_BAR_HEIGHT,
          paddingBottom: insets.bottom + spacing.md,
        },
      ]}
      onContentSizeChange={(_, contentHeight) => onScrollableChange?.(contentHeight > height + 1)}
    >
      <View testID="media-viewer.media" style={[styles.mediaBox, box]}>
        {children(box)}
      </View>
      {caption ? (
        <Text testID="media-viewer.caption" style={styles.caption} selectable>
          {caption}
        </Text>
      ) : null}
    </ScrollView>
  );
}

/**
 * Native play/pause/seek/mute via VideoView's built-in controls — no custom
 * scrubber needed. In the pager only the page on screen plays (`active`).
 */
function VideoViewer({
  mediaKey,
  onDismiss,
  active = true,
  aspect,
  caption,
}: {
  mediaKey: string;
  onDismiss: () => void;
  active?: boolean;
  aspect?: number;
  caption?: string | null;
}) {
  void onDismiss;
  const styles = useStyles(makeStyles);
  const media = useViewedMediaUri(mediaKey, 'video');
  const { uri } = media;
  const player = useVideoPlayer(uri, (p) => {
    if (active) p.play();
  });
  useEffect(() => {
    if (active) player.play();
    else player.pause();
  }, [active, player]);
  // A received video's shape isn't sent: read it once the file loads.
  const [loadedAspect, setLoadedAspect] = useState<number | undefined>(undefined);
  useEffect(() => {
    const sub = player.addListener('sourceLoad', ({ availableVideoTracks }) => {
      const size = availableVideoTracks[0]?.size;
      if (size && size.width > 0 && size.height > 0) setLoadedAspect(size.width / size.height);
    });
    return () => sub.remove();
  }, [player]);

  if (media.error) return <DownloadError media={media} kind="video" />;
  return (
    <View style={styles.flexFill}>
      <MediaStage aspect={aspect ?? loadedAspect} caption={caption}>
        {(box) => <VideoView style={box} player={player} nativeControls contentFit="contain" />}
      </MediaStage>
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

type MessagesParams = Extract<RootStackParamList['MediaViewer'], { kind: 'messages' }>;
type ViewerMessage = ReturnType<typeof useMessagesByIds>['messages'][number];

/** Width ÷ height from the message, when it has them (our own sends). */
function messageAspect(message: ViewerMessage): number | undefined {
  const { MEDIA_WIDTH: w, MEDIA_HEIGHT: h } = message;
  return w && h ? w / h : undefined;
}

function captionOf(message: ViewerMessage): string | null {
  return message.MEDIA_CAPTION?.trim() ? message.MEDIA_CAPTION : null;
}
/**
 * Chat photos/videos as messages: a left/right pager over `messageIds`
 * (one message, or an album's items). Top: sender, time and "n of N", then
 * Edit (once the file is on the phone). Replying, forwarding and sending
 * again are done from the chat. Each page shows the photo/video at
 * most 80% of the screen tall with its whole caption just below, and scrolls
 * when they don't fit (MediaStage).
 * No reactions here: react from the chat.
 */
function MessagesViewer({
  params,
  navigation,
}: {
  params: MessagesParams;
  navigation: RootScreenProps<'MediaViewer'>['navigation'];
}) {
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const myJid = useAppSelector((state) => state.auth.jid);
  const { messages, loading } = useMessagesByIds(params.chatRoomJid, params.messageIds);
  const [index, setIndex] = useState(params.index);
  const [zoomed, setZoomed] = useState(false);
  const current = messages[Math.min(index, Math.max(0, messages.length - 1))];

  // Everything was deleted while open (e.g. "delete for me" elsewhere).
  useEffect(() => {
    if (!loading && messages.length === 0) navigation.goBack();
  }, [loading, messages.length, navigation]);

  const senderName = useDisplayName(
    params.isGroup && current && current.CREATOR_JID !== myJid ? current.CREATOR_JID : null,
  );
  // The photo/video's file once it's on the phone: the editors work on it.
  const currentFileUri = useCachedMediaUri(
    current?.MSG_TYPE === MSG_TYPE.IMAGE || current?.MSG_TYPE === MSG_TYPE.VIDEO
      ? current.MEDIA_CLOUD
      : null,
  );

  const onPagerScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    setIndex(Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width)));
  };

  if (!current) {
    return (
      <View style={styles.container}>
        <DownloadingIndicator />
      </View>
    );
  }

  const isOwn = current.CREATOR_JID === myJid;
  const title = isOwn
    ? 'You'
    : params.isGroup
      ? (senderName ?? current.SENDER_NAME ?? 'Unknown')
      : params.chatTitle;

  const canEdit =
    !!currentFileUri && (current.MSG_TYPE === MSG_TYPE.IMAGE || isVideoEditingAvailable);
  const edit = () => {
    if (!currentFileUri) return;
    const target = {
      sourceUri: currentFileUri,
      chatRoomJid: params.chatRoomJid,
      isGroup: params.isGroup,
      chatTitle: params.chatTitle,
    };
    if (current.MSG_TYPE === MSG_TYPE.VIDEO) {
      navigation.navigate('VideoEdit', {
        ...target,
        durationMs: current.MEDIA_DURATION_MS ?? null,
      });
    } else {
      navigation.navigate('MediaEdit', target);
    }
  };

  return (
    <View testID="media-viewer.messages" style={styles.container}>
      <FlatList
        testID="media-viewer.pager"
        data={messages}
        horizontal
        pagingEnabled
        scrollEnabled={!zoomed}
        initialScrollIndex={Math.min(params.index, Math.max(0, messages.length - 1))}
        getItemLayout={(_, i) => ({ length: width, offset: width * i, index: i })}
        keyExtractor={(m) => String(m._ID)}
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onPagerScrollEnd}
        extraData={index}
        renderItem={({ item, index: i }) => (
          <View style={{ width }} testID={`media-viewer.page.${i}`}>
            {item.MSG_TYPE === MSG_TYPE.VIDEO ? (
              <VideoViewer
                mediaKey={item.MEDIA_CLOUD ?? ''}
                onDismiss={navigation.goBack}
                active={i === index}
                aspect={messageAspect(item)}
                caption={captionOf(item)}
              />
            ) : (
              <MediaImageViewer
                mediaKey={item.MEDIA_CLOUD ?? ''}
                onDismiss={navigation.goBack}
                onZoomChange={setZoomed}
                aspect={messageAspect(item)}
                caption={captionOf(item)}
              />
            )}
          </View>
        )}
      />

      <SafeAreaView style={styles.topBar} edges={['top']} pointerEvents="box-none">
        <Pressable
          testID="media-viewer.close"
          onPress={navigation.goBack}
          hitSlop={12}
          style={styles.closeButton}
        >
          <X size={24} strokeWidth={2} color="#FFFFFF" />
        </Pressable>
        <View style={styles.titleBlock}>
          <Text testID="media-viewer.sender" style={styles.senderTitle} numberOfLines={1}>
            {title}
          </Text>
          <Text testID="media-viewer.subtitle" style={styles.subtitle} numberOfLines={1}>
            {formatViewerTime(current.CREATED_TIME)}
            {messages.length > 1 ? ` · ${index + 1} of ${messages.length}` : ''}
          </Text>
        </View>
        {canEdit ? (
          <View style={styles.editButton}>
            <ButtonGhost testID="media-viewer.edit" label="Edit" onPress={edit} />
          </View>
        ) : null}
      </SafeAreaView>
    </View>
  );
}

function formatViewerTime(epochMs: number | null): string {
  if (!epochMs) return '';
  const date = new Date(epochMs);
  const time = date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
  return date.toDateString() === new Date().toDateString()
    ? `Today, ${time}`
    : `${date.toLocaleDateString()}, ${time}`;
}

const makeStyles = (_colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    flexFill: { flex: 1 },
    // Opaque, so a page scrolled under it (long caption) or a zoomed photo
    // never shows through behind the title and buttons.
    topBar: {
      position: 'absolute',
      top: 0,
      left: 0,
      right: 0,
      flexDirection: 'row',
      alignItems: 'center',
      backgroundColor: '#000000',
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
    titleBlock: { flex: 1, marginRight: spacing.xs },
    senderTitle: { ...typography.labelLg, color: '#FFFFFF' },
    subtitle: { ...typography.labelSm, color: 'rgba(255,255,255,0.75)' },
    stageContent: { justifyContent: 'center' },
    mediaBox: { alignSelf: 'center' },
    caption: {
      ...typography.bodyMd,
      color: '#FFFFFF',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
    },
    editButton: { marginRight: spacing.sm },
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
