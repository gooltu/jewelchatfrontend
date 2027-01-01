import { StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Copy, Forward, Info, Reply, Star, StarOff, Trash2, X } from 'lucide-react-native';
import {
  IconButton,
  useStyles,
  subTestID,
  type ThemeColors,
  spacing,
  typography,
} from '@components/design-system';

interface MessageSelectionBarProps {
  count: number;
  /** Every selected message is starred, so the star action unstars. */
  allStarred: boolean;
  /** Copy shows only when every selected message is text. */
  canCopy: boolean;
  onCancel: () => void;
  onForward: () => void;
  onToggleStar: () => void;
  onCopy: () => void;
  onDelete: () => void;
  /** Set only while exactly one message is selected: Reply shows then. */
  onReply?: () => void;
  /** Set only while exactly one of our own messages is selected: Info
   * (when it was sent, delivered and read) shows then. */
  onInfo?: () => void;
  /** Root id; children `.count`, `.cancel`, `.reply`, `.info`, `.forward`,
   * `.star`/`.unstar`, `.copy`, `.delete`. */
  testID?: string;
}

/**
 * Stands in for the conversation header while ChatDetailScreen is in
 * selection mode, which a long-press on any message starts (there is no
 * separate per-message menu): Reply with one message selected (and Info
 * when it is ours), plus Star,
 * Copy, Forward and Delete for one or many. The screen hides the
 * navigator's header meanwhile.
 * App-local, composed from the design system's IconButton: `Header` has no
 * leading-icon override (its leading control is always the back arrow) and
 * `HeaderAction` takes no per-action testID, so it can't name these the way
 * the E2E convention wants.
 */
export function MessageSelectionBar({
  count,
  allStarred,
  canCopy,
  onCancel,
  onForward,
  onToggleStar,
  onCopy,
  onDelete,
  onReply,
  onInfo,
  testID,
}: MessageSelectionBarProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  return (
    <View testID={testID} style={[styles.bar, { paddingTop: insets.top }]}>
      <View style={styles.row}>
        <IconButton
          testID={subTestID(testID, 'cancel')}
          icon={X}
          label="Cancel selection"
          onPress={onCancel}
        />
        <Text testID={subTestID(testID, 'count')} style={styles.count} numberOfLines={1}>
          {count}
        </Text>
        <View style={styles.actions}>
          {onReply ? (
            <IconButton
              testID={subTestID(testID, 'reply')}
              icon={Reply}
              label="Reply"
              onPress={onReply}
            />
          ) : null}
          {onInfo ? (
            <IconButton
              testID={subTestID(testID, 'info')}
              icon={Info}
              label="Message info"
              onPress={onInfo}
            />
          ) : null}
          <IconButton
            testID={subTestID(testID, allStarred ? 'unstar' : 'star')}
            icon={allStarred ? StarOff : Star}
            label={allStarred ? 'Unstar' : 'Star'}
            onPress={onToggleStar}
          />
          {canCopy ? (
            <IconButton
              testID={subTestID(testID, 'copy')}
              icon={Copy}
              label="Copy"
              onPress={onCopy}
            />
          ) : null}
          <IconButton
            testID={subTestID(testID, 'forward')}
            icon={Forward}
            label="Forward"
            onPress={onForward}
          />
          <IconButton
            testID={subTestID(testID, 'delete')}
            icon={Trash2}
            label="Delete"
            onPress={onDelete}
          />
        </View>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      backgroundColor: colors.surfaceContainerHigh,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    // Same 56pt bar height as the design system's Header, so swapping one
    // for the other doesn't shift the message list much.
    row: {
      height: 56,
      flexDirection: 'row',
      alignItems: 'center',
      paddingHorizontal: spacing.marginMobile,
      gap: spacing.md,
    },
    count: { ...typography.headlineMd, color: colors.onSurface, flex: 1 },
    actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.lg },
  });
