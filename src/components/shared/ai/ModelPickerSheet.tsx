import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Check } from 'lucide-react-native';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  radius,
  spacing,
  states,
  typography,
} from '@components/design-system';
import * as aiService from '@services/aiService';
import { formatExpiry, tierTag } from '../../../utils/aiFormat';
import type { AiModel, AiModelChoice, AiWallet } from '@app-types/ai';

interface ModelPickerSheetProps {
  visible: boolean;
  choice: AiModelChoice;
  models: AiModel[];
  wallet: AiWallet | null;
  onPick: (choice: AiModelChoice) => void;
  onClose: () => void;
  onOpenWallet: () => void;
  /** "Win" on a model not won yet: opens the Game tab. */
  onWinMore: () => void;
  /** Root id; rows `.auto` and `.model.<key>`, `.win.<key>`, `.wallet`, `.backdrop`. */
  testID?: string;
}

/**
 * "Answer with" (canvas screens 15, 8c): Auto (Fast only, in spend order),
 * then each chat model you have answers for, then those not won yet with a
 * Win button. Smart models are used only when picked here.
 */
export function ModelPickerSheet({
  visible,
  choice,
  models,
  wallet,
  onPick,
  onClose,
  onOpenWallet,
  onWinMore,
  testID = 'ai-model-picker',
}: ModelPickerSheetProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  const chatModels = models.filter((m) => m.kind === 'chat');
  const mine = chatModels.filter((m) => aiService.unitsFor(wallet, m.key) > 0);
  const notWon = chatModels.filter((m) => aiService.unitsFor(wallet, m.key) === 0);
  const autoOrderNames = (wallet?.autoOrder ?? []).map((k) => aiService.modelName(k, models));
  const autoDesc = autoOrderNames.length
    ? `${autoOrderNames.join(', then ')}. Never uses Smart answers.`
    : 'No Fast answers left. Win more in the game.';

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <Pressable testID={subTestID(testID, 'backdrop')} style={styles.backdrop} onPress={onClose} />
      <View testID={testID} style={[styles.sheet, { paddingBottom: insets.bottom + spacing.md }]}>
        <View style={styles.handle} />
        <View style={styles.titleRow}>
          <Text style={styles.title}>Answer with</Text>
          <ButtonGhost testID={subTestID(testID, 'wallet')} label="See wallet" onPress={onOpenWallet} />
        </View>
        <ScrollView style={styles.scroll}>
          <Option
            testID={subTestID(testID, 'auto')}
            name="Auto · Fast"
            desc={autoDesc}
            left={aiService.autoUnits(wallet, models)}
            selected={choice === 'auto'}
            onPress={() => onPick('auto')}
          />
          {mine.length > 0 ? <Text style={styles.section}>OR PICK ONE</Text> : null}
          {mine.map((m) => {
            const balance = wallet?.models.find((b) => b.key === m.key);
            const expiry = formatExpiry(aiService.soonestExpiry(balance));
            return (
              <Option
                key={m.key}
                testID={subTestID(testID, `model.${m.key}`)}
                name={`${m.name} · ${tierTag(m)}`}
                desc={m.available ? [m.maker, expiry].filter(Boolean).join(' · ') : 'Resting right now'}
                left={aiService.unitsFor(wallet, m.key)}
                selected={choice === m.key}
                disabled={!m.available}
                onPress={() => onPick(m.key)}
              />
            );
          })}
          {notWon.length > 0 ? <Text style={styles.section}>NO ANSWERS LEFT</Text> : null}
          {notWon.map((m) => (
            <View key={m.key} style={styles.option}>
              <View style={styles.optionText}>
                <Text style={styles.optionName}>{`${m.name} · ${tierTag(m)}`}</Text>
                <Text style={styles.optionDesc}>{m.available ? m.maker : 'Coming soon'}</Text>
              </View>
              <ButtonGhost testID={subTestID(testID, `win.${m.key}`)} label="Win" onPress={onWinMore} />
            </View>
          ))}
        </ScrollView>
      </View>
    </Modal>
  );
}

function Option({
  name,
  desc,
  left,
  selected,
  disabled,
  onPress,
  testID,
}: {
  name: string;
  desc: string;
  left: number;
  selected: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="radio"
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.option,
        selected && styles.optionSelected,
        pressed && { opacity: states.pressedOpacity },
        disabled && { opacity: states.disabledOpacity },
      ]}
    >
      <View style={styles.optionText}>
        <Text style={styles.optionName}>{name}</Text>
        <Text style={styles.optionDesc}>{desc}</Text>
      </View>
      <Text style={styles.left}>{left}</Text>
      {selected ? <Check size={18} color={styles.check.color} /> : <View style={styles.checkSpace} />}
    </Pressable>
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
      maxHeight: '80%',
    },
    handle: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.outline,
      marginVertical: spacing.sm,
    },
    titleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
    title: { ...typography.headlineMd, color: colors.onSurface },
    scroll: { flexGrow: 0 },
    section: { ...typography.labelSm, color: colors.onSurfaceVariant, marginTop: spacing.md, marginBottom: spacing.xs },
    option: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 56,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      borderRadius: radius.md,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
      backgroundColor: colors.surfaceContainer,
      marginBottom: spacing.sm,
    },
    optionSelected: { borderColor: colors.primaryContainer, backgroundColor: colors.navActive },
    optionText: { flex: 1 },
    optionName: { ...typography.bodyLg, color: colors.onSurface },
    optionDesc: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    left: { ...typography.labelLg, color: colors.onSurface },
    check: { color: colors.primary },
    checkSpace: { width: 18 },
  });
