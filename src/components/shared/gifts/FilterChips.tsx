import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import {
  useStyles,
  type ThemeColors,
  fontFamilies,
  radius,
  states,
} from '@components/design-system';

export interface FilterChipOption<K extends string> {
  key: K;
  label: string;
}

/**
 * A row of single-select filter chips (the AI tab's Text / Image / Video /
 * Audio). Selected: primary fill; otherwise outlined. The design system has
 * no chip yet, so this is built from its tokens. testIDs:
 * `<testIDPrefix>.<key>` (+ `.selected`).
 */
export function FilterChips<K extends string>({
  options,
  selected,
  onSelect,
  testIDPrefix,
}: {
  options: FilterChipOption<K>[];
  selected: K;
  onSelect: (key: K) => void;
  testIDPrefix: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
    >
      {options.map(({ key, label }) => {
        const isSelected = key === selected;
        return (
          <Pressable
            key={key}
            testID={`${testIDPrefix}.${key}${isSelected ? '.selected' : ''}`}
            style={({ pressed }) => [
              styles.chip,
              isSelected && styles.chipSelected,
              pressed && { opacity: states.pressedOpacity },
            ]}
            onPress={() => onSelect(key)}
            accessibilityRole="button"
            accessibilityState={{ selected: isSelected }}
          >
            <Text style={[styles.label, isSelected && styles.labelSelected]}>{label}</Text>
          </Pressable>
        );
      })}
    </ScrollView>
  );
}

// The mockup's chips: 36 px tall, 14 px side padding, 13 px label, 8 px
// apart, 12 px above the row. The selected chip keeps a 1 px edge in its own
// fill so selecting doesn't shift the row.
const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { gap: 8, paddingHorizontal: 16, paddingTop: 12 },
    chip: {
      minHeight: 36,
      justifyContent: 'center',
      paddingHorizontal: 14,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
    label: {
      fontFamily: fontFamilies.interSemiBold,
      fontSize: 13,
      lineHeight: 16,
      color: colors.onSurfaceVariant,
    },
    labelSelected: { color: colors.onPrimary },
  });
