import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { LucideIcon } from 'lucide-react-native';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  radius,
  spacing,
  states,
  typography,
} from '@components/design-system';

export interface AiActionSheetItem {
  key: string;
  label: string;
  Icon: LucideIcon;
  /** Red row, for Delete. */
  destructive?: boolean;
  onPress: () => void;
}

/**
 * The bottom action list Jewel AI uses: a thread's Rename/Pin/Delete and an
 * answer's Copy/Forward/Share. Same Modal pattern as ConversationActionSheet.
 * Rows get `<testID>.<key>`, the backdrop `<testID>.backdrop`.
 */
export function AiActionSheet({
  visible,
  title,
  items,
  onClose,
  testID,
}: {
  visible: boolean;
  title: string;
  items: AiActionSheetItem[];
  onClose: () => void;
  testID: string;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  if (!visible) return null;
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID={subTestID(testID, 'backdrop')} style={styles.backdrop} onPress={onClose} />
      <View testID={testID} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.handle} />
        <Text style={styles.title} numberOfLines={1}>
          {title}
        </Text>
        {items.map(({ key, label, Icon, destructive, onPress }) => {
          const color = destructive ? colors.error : colors.onSurface;
          return (
            <Pressable
              key={key}
              testID={subTestID(testID, key)}
              onPress={onPress}
              style={({ pressed }) => [styles.row, pressed && { opacity: states.pressedOpacity }]}
            >
              <Icon size={20} color={color} />
              <Text style={[typography.bodyLg, { color }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
    </Modal>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    backdrop: { flex: 1, backgroundColor: colors.backdrop },
    sheet: {
      backgroundColor: colors.surfaceContainerHigh,
      borderTopLeftRadius: radius.xl,
      borderTopRightRadius: radius.xl,
      paddingTop: spacing.sm,
      paddingHorizontal: spacing.lg,
    },
    handle: { alignSelf: 'center', width: 36, height: 4, borderRadius: 2, backgroundColor: colors.outline, marginVertical: spacing.sm },
    title: { ...typography.labelLg, color: colors.onSurface, marginBottom: spacing.sm },
    row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md },
  });
