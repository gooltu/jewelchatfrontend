import { Pressable, StyleSheet, Text, View } from 'react-native';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  fontFamilies,
  states,
} from '@components/design-system';
import { GiftGlyph, type GiftGlyphName } from './GiftGlyph';
import type { GiftTab } from '@app-types/gifts';

const TABS: { key: GiftTab; label: string; icon: GiftGlyphName }[] = [
  { key: 'ai', label: 'AI credits', icon: 'sparkle' },
  { key: 'digital', label: 'Digital gifts', icon: 'cards' },
];

/**
 * The Game tab's full-width, underlined two-tab bar (AI credits / Digital
 * gifts), drawn to the "Game tab" mockup: 52 px tabs, 15 px label with an
 * 18 px icon, the selected one in primary with a 3 px underline sitting on
 * the bar's 1 px bottom rule. The design system has no tab bar yet, so this
 * is built from its tokens. testIDs: `game.gifts.tab.<ai|digital>` (+ `.selected`).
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
      {TABS.map(({ key, label, icon }) => {
        const isSelected = key === selected;
        const color = isSelected ? colors.primary : colors.outline;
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
            <GiftGlyph name={icon} size={18} color={color} />
            <Text style={[styles.label, { color }]}>{label}</Text>
            {isSelected ? <View style={styles.underline} /> : null}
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
      borderBottomWidth: 1,
      borderBottomColor: colors.surfaceContainerHighest,
    },
    tab: {
      flex: 1,
      minHeight: 52,
      marginBottom: -1,
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 8,
    },
    label: { fontFamily: fontFamilies.interSemiBold, fontSize: 15, lineHeight: 18 },
    underline: {
      position: 'absolute',
      left: 0,
      right: 0,
      bottom: 0,
      height: 3,
      backgroundColor: colors.primary,
    },
  });
