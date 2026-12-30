import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useStyles, subTestID, type ThemeColors, spacing, radius } from '@components/design-system';

/** The reactions offered. One per person per message (see chatService.setMessageReaction). */
export const QUICK_REACTIONS = ['👍', '❤️', '😂', '😮', '😢', '🙏'] as const;

interface QuickReactionBarProps {
  /** Our current reaction on the message, highlighted; tapping it again removes it. */
  selectedEmoji: string | null;
  onPick: (emoji: string) => void;
  /** Root id; each option is `.option.<index>` in QUICK_REACTIONS order. */
  testID?: string;
}

/**
 * The row of reactions shown under MessageSelectionBar while exactly one
 * message is selected. App-local: the design system has a ReactionPill but
 * no reaction picker.
 */
export function QuickReactionBar({ selectedEmoji, onPick, testID }: QuickReactionBarProps) {
  const styles = useStyles(makeStyles);
  return (
    <View testID={testID} style={styles.bar} accessibilityRole="toolbar">
      {QUICK_REACTIONS.map((emoji, i) => {
        const selected = emoji === selectedEmoji;
        return (
          <Pressable
            key={emoji}
            testID={subTestID(testID, 'option', i)}
            accessibilityRole="button"
            accessibilityLabel={selected ? `Remove reaction ${emoji}` : `React with ${emoji}`}
            accessibilityState={{ selected }}
            hitSlop={4}
            onPress={() => onPick(emoji)}
            style={({ pressed }) => [
              styles.option,
              selected && styles.optionSelected,
              pressed && styles.optionPressed,
            ]}
          >
            <Text style={styles.emoji}>{emoji}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    bar: {
      flexDirection: 'row',
      justifyContent: 'space-around',
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surfaceContainerHigh,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    option: {
      width: 44,
      height: 44,
      borderRadius: radius.full,
      alignItems: 'center',
      justifyContent: 'center',
    },
    optionSelected: { backgroundColor: colors.primaryContainer },
    optionPressed: { backgroundColor: colors.surfaceContainerHighest },
    emoji: { fontSize: 26 },
  });
