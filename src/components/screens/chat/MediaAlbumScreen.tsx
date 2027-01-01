import { useLayoutEffect } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Image } from 'expo-image';
import { Play } from 'lucide-react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { spacing, typography, useStyles, type ThemeColors } from '@components/design-system';
import { useMessagesByIds } from '@hooks/useMessagesByIds';
import { useViewedMediaUri } from '@hooks/useViewedMediaUri';
import { useResolvedMediaUri } from '@hooks/useResolvedMediaUri';
import { msToClockString } from '@media/mediaUploadService';
import { MSG_TYPE, type ChatMessage } from '@app-types/chat';
import type { AppStackOptions, RootScreenProps } from '@navigation/types';
import { albumCaption } from '../../../utils/mediaAlbum';

/** "3 photos", "2 videos" or "5 items". */
export function albumTitle(messages: ChatMessage[]): string {
  const videos = messages.filter((m) => m.MSG_TYPE === MSG_TYPE.VIDEO).length;
  const n = messages.length;
  if (videos === 0) return `${n} photo${n === 1 ? '' : 's'}`;
  if (videos === n) return `${n} video${n === 1 ? '' : 's'}`;
  return `${n} items`;
}

/**
 * Opened by tapping an album bubble: its photos/videos one under another, at
 * full width, with the caption at the top. Opening the album counts as
 * opening its photos, so they download here (useViewedMediaUri, which also
 * saves them to the gallery when Media visibility is on). Tapping an
 * item opens it in MediaViewerScreen, swipeable across the album.
 */
export function MediaAlbumScreen({ navigation, route }: RootScreenProps<'MediaAlbum'>) {
  const { chatRoomJid, messageIds } = route.params;
  const styles = useStyles(makeStyles);
  const { messages, loading } = useMessagesByIds(chatRoomJid, messageIds);
  const caption = albumCaption(messages);

  useLayoutEffect(() => {
    const options: AppStackOptions = { title: loading ? '' : albumTitle(messages) };
    navigation.setOptions(options);
  }, [navigation, loading, messages]);

  const open = (index: number) =>
    navigation.navigate('MediaViewer', {
      kind: 'messages',
      chatRoomJid,
      isGroup: route.params.isGroup,
      chatTitle: route.params.chatTitle,
      messageIds: messages.map((m) => m._ID),
      index,
    });

  return (
    <SafeAreaView testID="media-album" style={styles.container} edges={['bottom']}>
      <FlatList
        testID="media-album.list"
        data={messages}
        keyExtractor={(m) => String(m._ID)}
        contentContainerStyle={styles.listContent}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        ListHeaderComponent={
          caption ? (
            <Text testID="media-album.caption" style={[typography.bodyLg, styles.caption]}>
              {caption}
            </Text>
          ) : null
        }
        ListEmptyComponent={loading ? <ActivityIndicator style={styles.loading} /> : null}
        renderItem={({ item, index }) => (
          <AlbumItem
            message={item}
            testID={`media-album.item.${index}`}
            onPress={() => open(index)}
          />
        )}
      />
    </SafeAreaView>
  );
}

function AlbumItem({
  message,
  testID,
  onPress,
}: {
  message: ChatMessage;
  testID: string;
  onPress: () => void;
}) {
  const styles = useStyles(makeStyles);
  const isVideo = message.MSG_TYPE === MSG_TYPE.VIDEO;
  const photo = useViewedMediaUri(isVideo ? null : message.MEDIA_CLOUD, 'image');
  const poster = useResolvedMediaUri(isVideo ? message.MEDIA_CLOUD_THUMBNAIL : null);
  const uri = isVideo ? poster : photo.uri;
  const aspectRatio =
    message.MEDIA_WIDTH && message.MEDIA_HEIGHT
      ? message.MEDIA_WIDTH / message.MEDIA_HEIGHT
      : 4 / 3;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={isVideo ? 'Open video' : 'Open photo'}
      onPress={onPress}
      style={[styles.item, { aspectRatio }]}
    >
      {uri ? <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" /> : null}
      {!uri && !photo.error ? (
        <ActivityIndicator style={StyleSheet.absoluteFill} color="#FFFFFF" />
      ) : null}
      {photo.error ? (
        <Text testID={`${testID}.expired`} style={[typography.labelSm, styles.unavailable]}>
          {photo.error === 'expired' ? 'This photo has expired' : "Couldn't download this photo"}
        </Text>
      ) : null}
      {isVideo ? (
        <View style={styles.videoBadge} pointerEvents="none">
          <Play size={28} color="#FFFFFF" fill="#FFFFFF" />
          <Text style={[typography.labelSm, styles.duration]}>
            {msToClockString(message.MEDIA_DURATION_MS ?? 0)}
          </Text>
        </View>
      ) : null}
    </Pressable>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    listContent: { paddingVertical: spacing.sm },
    separator: { height: spacing.xs },
    caption: { color: colors.onSurface, paddingHorizontal: spacing.md, paddingBottom: spacing.sm },
    loading: { marginTop: spacing.lg },
    item: {
      width: '100%',
      backgroundColor: colors.surfaceContainerHigh,
      alignItems: 'center',
      justifyContent: 'center',
      overflow: 'hidden',
    },
    unavailable: { color: colors.onSurfaceVariant, textAlign: 'center', padding: spacing.md },
    videoBadge: {
      ...StyleSheet.absoluteFill,
      alignItems: 'center',
      justifyContent: 'center',
      backgroundColor: 'rgba(0,0,0,0.2)',
    },
    duration: { color: '#FFFFFF', marginTop: spacing.xs },
  });
