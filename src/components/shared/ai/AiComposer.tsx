import { StyleSheet, TextInput, View } from 'react-native';
import { ArrowUp, Square } from 'lucide-react-native';
import {
  useStyles,
  useThemeColors,
  subTestID,
  type ThemeColors,
  IconButton,
  radius,
  spacing,
  typography,
} from '@components/design-system';

interface AiComposerProps {
  value: string;
  onChangeText: (text: string) => void;
  onSend: () => void;
  /** While an answer streams, the send button becomes Stop. */
  answering: boolean;
  onStop: () => void;
  placeholder: string;
  disabled?: boolean;
  /** Root id; `.input`, `.send`, `.stop`. */
  testID?: string;
}

/**
 * The Jewel AI thread composer: a multi-line field and Send, which becomes
 * Stop while an answer is coming in. App-local because the design system's
 * ChatInputBar always shows the emoji panel and voice recorder, which an AI
 * thread has no use for; built from its IconButton and theme tokens.
 */
export function AiComposer({
  value,
  onChangeText,
  onSend,
  answering,
  onStop,
  placeholder,
  disabled,
  testID = 'ai-chat.composer',
}: AiComposerProps) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const canSend = !disabled && !answering && value.trim().length > 0;
  return (
    <View testID={testID} style={styles.row}>
      <TextInput
        testID={subTestID(testID, 'input')}
        style={styles.input}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={colors.onSurfaceVariant}
        multiline
        maxLength={4000}
        editable={!disabled}
        accessibilityLabel="Message Jewel AI"
      />
      {answering ? (
        <IconButton testID={subTestID(testID, 'stop')} icon={Square} variant="filled" onPress={onStop} label="Stop the answer" />
      ) : (
        <IconButton
          testID={subTestID(testID, 'send')}
          icon={ArrowUp}
          variant="filled"
          disabled={!canSend}
          onPress={onSend}
          label="Send"
        />
      )}
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: {
      flexDirection: 'row',
      alignItems: 'flex-end',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      backgroundColor: colors.surface,
    },
    input: {
      ...typography.bodyLg,
      flex: 1,
      color: colors.onSurface,
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: radius.xl,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
      paddingBottom: spacing.sm,
      minHeight: 44,
      maxHeight: 140,
    },
  });
