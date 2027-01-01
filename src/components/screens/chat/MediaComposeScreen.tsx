import { useCallback, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
  type ListRenderItemInfo,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Image } from 'expo-image';
import { useVideoPlayer, VideoView } from 'expo-video';
import * as ImagePicker from 'expo-image-picker';
import { Pencil, Play, Plus, Scissors, SendHorizontal, Trash2, X } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  radius,
  spacing,
  Toast,
  typography,
  useStyles,
  type ThemeColors,
} from '@components/design-system';
import { setTransientBackgroundExpected } from '@hooks/useAppState';
import { useAppSelector } from '@store/hooks';
import * as chatService from '@services/chatService';
import {
  prepareImageForUpload,
  prepareVideoForUpload,
  type PickedMedia,
} from '@media/mediaUploadService';
import { acceptPickedMedia, MAX_CAPTION_LENGTH, MAX_MEDIA_PER_SEND } from '@media/pickedMedia';
import { isVideoEditingAvailable } from '@media/videoEditing';
import type { RootScreenProps } from '@navigation/types';

const THUMB_SIZE = 56;

/**
 * WhatsApp-style send preview for photos/videos picked from the gallery:
 * a large swipeable preview, a strip of thumbnails (tap to show, the trash
 * button removes the one shown, + adds more), one caption, and Send.
 * One item goes as a lone photo/video; several go as an album
 * (chatService.sendMediaItems), the caption on its first item.
 */
export function MediaComposeScreen({ navigation, route }: RootScreenProps<'MediaCompose'>) {
  const { chatRoomJid, isGroup, title } = route.params;
  const styles = useStyles(makeStyles);
  const { width } = useWindowDimensions();
  const myJid = useAppSelector((state) => state.auth.jid);
  const [items, setItems] = useState<PickedMedia[]>(route.params.assets);
  const [current, setCurrent] = useState(0);
  const [caption, setCaption] = useState('');
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const pagerRef = useRef<FlatList<PickedMedia>>(null);

  // An editor handed back an edited copy (MediaEdit/VideoEdit with
  // composeIndex): swap it in, once per hand-back.
  // The editor also saved it to the gallery (or failed to): a toast says so.
  const { editedIndex, editedAsset, editedAt, editedSavedToGallery } = route.params;
  const [appliedEdit, setAppliedEdit] = useState<number | undefined>(undefined);
  const [savedToast, setSavedToast] = useState<'saved' | 'not-saved' | null>(null);
  if (editedAt != null && editedAt !== appliedEdit && editedAsset && editedIndex != null) {
    setAppliedEdit(editedAt);
    setItems((prev) => prev.map((item, index) => (index === editedIndex ? editedAsset : item)));
    setSavedToast(editedSavedToGallery ? 'saved' : 'not-saved');
  }
  const hideSavedToast = useCallback(() => setSavedToast(null), []);

  const currentItem = items[current];
  const canEditCurrent = !!currentItem && (currentItem.type !== 'video' || isVideoEditingAvailable);
  const editCurrent = () => {
    if (!currentItem) return;
    if (currentItem.type === 'video') {
      navigation.navigate('VideoEdit', {
        sourceUri: currentItem.uri,
        durationMs: currentItem.duration ?? null,
        chatRoomJid,
        isGroup,
        chatTitle: title,
        composeIndex: current,
      });
    } else {
      navigation.navigate('MediaEdit', {
        sourceUri: currentItem.uri,
        chatRoomJid,
        isGroup,
        chatTitle: title,
        composeIndex: current,
      });
    }
  };

  const show = useCallback((index: number) => {
    setCurrent(index);
    pagerRef.current?.scrollToIndex({ index, animated: true });
  }, []);

  const onPagerScrollEnd = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const index = Math.round(event.nativeEvent.contentOffset.x / Math.max(1, width));
    if (index !== current) setCurrent(index);
  };

  const removeCurrent = () => {
    if (items.length <= 1) {
      navigation.goBack();
      return;
    }
    const next = items.filter((_, index) => index !== current);
    setItems(next);
    setCurrent(Math.min(current, next.length - 1));
  };

  const addMore = async () => {
    const room = MAX_MEDIA_PER_SEND - items.length;
    if (room <= 0) {
      Alert.alert(`You can send up to ${MAX_MEDIA_PER_SEND} photos and videos at once.`);
      return;
    }
    setTransientBackgroundExpected(true);
    let result: ImagePicker.ImagePickerResult;
    try {
      result = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images', 'videos'],
        quality: 1,
        allowsMultipleSelection: true,
        selectionLimit: room,
        orderedSelection: true,
      });
    } finally {
      setTransientBackgroundExpected(false);
    }
    if (result.canceled) return;
    const { accepted, problem } = acceptPickedMedia(result.assets, room);
    if (problem) Alert.alert(problem);
    if (accepted.length > 0) {
      setItems((prev) => [...prev, ...accepted]);
    }
  };

  const send = async () => {
    if (!myJid || progress || items.length === 0) return;
    setProgress({ done: 0, total: items.length });
    try {
      const prepared: chatService.PreparedMediaItem[] = [];
      for (const [index, asset] of items.entries()) {
        const kind = asset.type === 'video' ? 'video' : 'image';
        prepared.push({
          kind,
          prepared:
            kind === 'video'
              ? await prepareVideoForUpload(asset)
              : await prepareImageForUpload(asset),
        });
        setProgress({ done: index + 1, total: items.length });
      }
      await chatService.sendMediaItems({
        chatRoomJid,
        isGroupMsg: isGroup,
        senderJid: myJid,
        senderName: null,
        items: prepared,
        caption,
      });
      navigation.goBack();
    } catch (error) {
      if (__DEV__) console.log('[MediaComposeScreen] send failed:', error);
      setProgress(null);
      Alert.alert("Couldn't prepare those files", 'Try again.');
    }
  };

  const renderPage = ({ item, index }: ListRenderItemInfo<PickedMedia>) => (
    <View style={{ width }} testID={`media-compose.page.${index}`}>
      {item.type === 'video' ? (
        <ComposeVideo uri={item.uri} active={index === current} />
      ) : (
        <Image source={{ uri: item.uri }} style={styles.fill} contentFit="contain" />
      )}
    </View>
  );

  const summary = useMemo(() => {
    const videos = items.filter((item) => item.type === 'video').length;
    const photos = items.length - videos;
    const parts: string[] = [];
    if (photos) parts.push(`${photos} photo${photos === 1 ? '' : 's'}`);
    if (videos) parts.push(`${videos} video${videos === 1 ? '' : 's'}`);
    return parts.join(', ');
  }, [items]);

  return (
    <SafeAreaView testID="media-compose" style={styles.container} edges={['top', 'bottom']}>
      <View style={styles.topBar}>
        <Pressable
          testID="media-compose.close"
          accessibilityLabel="Close"
          onPress={() => navigation.goBack()}
          hitSlop={10}
          style={styles.topButton}
        >
          <X size={24} color="#FFFFFF" />
        </Pressable>
        <View style={styles.topTitleWrap}>
          <Text numberOfLines={1} style={[typography.labelLg, styles.topTitle]}>
            {title}
          </Text>
          <Text style={[typography.labelSm, styles.topSubtitle]}>{summary}</Text>
        </View>
        {canEditCurrent ? (
          <Pressable
            testID="media-compose.edit"
            accessibilityLabel={
              currentItem?.type === 'video' ? 'Edit this video' : 'Edit this photo'
            }
            onPress={editCurrent}
            hitSlop={10}
            style={styles.topButton}
            disabled={!!progress}
          >
            {currentItem?.type === 'video' ? (
              <Scissors size={22} color="#FFFFFF" />
            ) : (
              <Pencil size={22} color="#FFFFFF" />
            )}
          </Pressable>
        ) : null}
        <Pressable
          testID="media-compose.remove"
          accessibilityLabel="Remove this item"
          onPress={removeCurrent}
          hitSlop={10}
          style={styles.topButton}
          disabled={!!progress}
        >
          <Trash2 size={22} color="#FFFFFF" />
        </Pressable>
      </View>

      {savedToast ? (
        <SafeAreaView style={styles.toastWrap} edges={['top']} pointerEvents="box-none">
          {savedToast === 'saved' ? (
            <Toast
              testID="media-compose.toast.saved"
              variant="success"
              title="Saved a copy to your gallery"
              description={
                Platform.OS === 'ios' ? "It's in Photos." : "It's in the JewelChat album."
              }
              onDismiss={hideSavedToast}
            />
          ) : (
            <Toast
              testID="media-compose.toast.not-saved"
              variant="warning"
              title="Couldn't save the edit to your gallery"
              description="You can still send it."
              onDismiss={hideSavedToast}
            />
          )}
        </SafeAreaView>
      ) : null}

      <FlatList
        ref={pagerRef}
        testID="media-compose.preview"
        data={items}
        keyExtractor={(item, index) => `${item.uri}-${index}`}
        renderItem={renderPage}
        horizontal
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={onPagerScrollEnd}
        getItemLayout={(_, index) => ({ length: width, offset: width * index, index })}
        style={styles.pager}
        extraData={current}
      />

      {/* Padding on Android too: edge-to-edge (SDK 57) never resizes the
          window for the keyboard, so nothing else lifts the caption bar. */}
      <KeyboardAvoidingView behavior="padding">
        <View style={styles.strip}>
          <FlatList
            horizontal
            data={items}
            keyExtractor={(item, index) => `${item.uri}-thumb-${index}`}
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.stripContent}
            renderItem={({ item, index }) => (
              <Pressable
                testID={`media-compose.thumb.${index}`}
                accessibilityLabel={`${item.type === 'video' ? 'Video' : 'Photo'} ${index + 1} of ${items.length}`}
                onPress={() => show(index)}
                style={[styles.thumb, index === current && styles.thumbSelected]}
              >
                <Image
                  source={{ uri: item.uri }}
                  style={StyleSheet.absoluteFill}
                  contentFit="cover"
                />
                {item.type === 'video' ? (
                  <View style={styles.thumbPlay} pointerEvents="none">
                    <Play size={14} color="#FFFFFF" fill="#FFFFFF" />
                  </View>
                ) : null}
              </Pressable>
            )}
            ListFooterComponent={
              items.length < MAX_MEDIA_PER_SEND ? (
                <Pressable
                  testID="media-compose.add"
                  accessibilityLabel="Add photos or videos"
                  onPress={() => void addMore()}
                  style={[styles.thumb, styles.addThumb]}
                  disabled={!!progress}
                >
                  <Plus size={22} color="#FFFFFF" />
                </Pressable>
              ) : null
            }
          />
        </View>

        <View style={styles.captionRow}>
          <TextInput
            testID="media-compose.caption"
            value={caption}
            onChangeText={setCaption}
            placeholder="Add a caption…"
            placeholderTextColor="rgba(255,255,255,0.6)"
            style={[typography.bodyMd, styles.captionInput]}
            multiline
            maxLength={MAX_CAPTION_LENGTH}
            editable={!progress}
          />
          <Pressable
            testID="media-compose.send"
            accessibilityLabel="Send"
            onPress={() => void send()}
            disabled={!!progress}
            style={styles.sendButton}
          >
            {progress ? (
              <ActivityIndicator color={styles.sendIcon.color} />
            ) : (
              <SendHorizontal size={22} color={styles.sendIcon.color} />
            )}
          </Pressable>
        </View>
        {progress ? (
          <Text testID="media-compose.preparing" style={[typography.labelSm, styles.preparing]}>
            {progress.total > 1
              ? `Preparing ${Math.min(progress.done + 1, progress.total)} of ${progress.total}…`
              : 'Preparing…'}
          </Text>
        ) : null}
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

/** A picked video in the preview: plays only while its page is shown. */
function ComposeVideo({ uri, active }: { uri: string; active: boolean }) {
  const styles = useStyles(makeStyles);
  const player = useVideoPlayer(uri, (p) => {
    p.loop = true;
  });
  if (!active && player.playing) player.pause();
  return <VideoView style={styles.fill} player={player} nativeControls contentFit="contain" />;
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: '#000000' },
    // Below the top bar (close, edit, remove), over the preview.
    toastWrap: {
      position: 'absolute',
      top: 72,
      left: 0,
      right: 0,
      zIndex: 10,
      paddingHorizontal: spacing.md,
    },
    fill: { flex: 1 },
    topBar: {
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      gap: spacing.sm,
    },
    topButton: { padding: spacing.xs },
    topTitleWrap: { flex: 1 },
    topTitle: { color: '#FFFFFF' },
    topSubtitle: { color: 'rgba(255,255,255,0.7)' },
    pager: { flex: 1 },
    strip: { paddingVertical: spacing.sm },
    stripContent: { paddingHorizontal: spacing.md, gap: spacing.sm },
    thumb: {
      width: THUMB_SIZE,
      height: THUMB_SIZE,
      borderRadius: radius.sm,
      overflow: 'hidden',
      borderWidth: 2,
      borderColor: 'transparent',
    },
    thumbSelected: { borderColor: colors.primary },
    thumbPlay: {
      ...StyleSheet.absoluteFill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.25)',
    },
    addThumb: {
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(255,255,255,0.15)',
    },
    captionRow: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      paddingHorizontal: spacing.md,
      paddingBottom: spacing.sm,
      gap: spacing.sm,
    },
    captionInput: {
      flex: 1,
      maxHeight: 120,
      minHeight: 44,
      color: '#FFFFFF',
      backgroundColor: 'rgba(255,255,255,0.12)',
      borderRadius: radius.lg,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm + 2,
      paddingBottom: spacing.sm + 2,
    },
    sendButton: {
      width: 48,
      height: 48,
      borderRadius: 24,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: colors.primaryContainer,
    },
    sendIcon: { color: colors.onPrimaryContainer },
    preparing: {
      color: 'rgba(255,255,255,0.75)',
      textAlign: 'center',
      paddingBottom: spacing.sm,
    },
  });
