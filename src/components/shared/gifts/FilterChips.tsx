import { Pressable, ScrollView, StyleSheet, Text } from 'react-native';
import {
  useStyles,
  type ThemeColors,
  spacing,
  radius,
  typography,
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

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    row: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
    chip: {
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.xs + 2,
      borderRadius: radius.full,
      borderWidth: 1,
      borderColor: colors.outlineVariant,
    },
    chipSelected: { backgroundColor: colors.primary, borderColor: colors.primary },
    label: { ...typography.labelLg, color: colors.onSurfaceVariant },
    labelSelected: { color: colors.onPrimary },
  });
