import { Layers, Sparkles, type LucideIcon } from 'lucide-react-native';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  spacing,
  typography,
  states,
} from '@components/design-system';
import type { GiftTab } from '@app-types/gifts';

const TABS: { key: GiftTab; label: string; icon: LucideIcon }[] = [
  { key: 'ai', label: 'AI credits', icon: Sparkles },
  { key: 'digital', label: 'Digital gifts', icon: Layers },
];

/**
 * The Game tab's full-width, underlined two-tab bar (AI credits / Digital
 * gifts). The design system has no tab bar yet, so this is built from its
 * tokens. testIDs: `game.gifts.tab.<ai|digital>` (+ `.selected`).
 */
export function GiftTabs({
  selected,
  onSelect,
}: {
  selected: GiftTab;
  onSelect: (tab: GiftTab) => void;
}) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {TABS.map(({ key, label, icon: Icon }) => {
        const isSelected = key === selected;
        const color = isSelected ? colors.primary : colors.onSurfaceVariant;
        return (
          <Pressable
            key={key}
            testID={`game.gifts.tab.${key}${isSelected ? '.selected' : ''}`}
            style={({ pressed }) => [styles.tab, pressed && { opacity: states.pressedOpacity }]}
            onPress={() => onSelect(key)}
            accessibilityRole="tab"
            accessibilityState={{ selected: isSelected }}
            accessibilityLabel={label}
          >
            <View style={styles.tabInner}>
              <Icon size={18} color={color} />
              <Text style={[styles.label, { color }]}>{label}</Text>
            </View>
            <View style={[styles.underline, isSelected && { backgroundColor: colors.primary }]} />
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
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    tab: { flex: 1, alignItems: 'stretch' },
    tabInner: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: spacing.xs,
      paddingVertical: spacing.sm + spacing.xs,
    },
    label: { ...typography.labelLg },
    underline: { height: 3, backgroundColor: 'transparent' },
  });
