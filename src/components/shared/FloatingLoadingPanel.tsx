import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { useStyles, useThemeColors, type ThemeColors, radius, spacing, typography } from '@components/design-system';
import { useAppSelector } from '@store/hooks';

/**
 * Mounted once at the app root (App.tsx), floating above whatever screen is
 * active — see loadingService.ts for how flows opt into showing it.
 * `pointerEvents="none"` on the wrapper so it never blocks touches to the
 * screen underneath; it's a status indicator, not a blocking modal.
 *
 * Appears only after SHOW_DELAY_MS of continuous loading, so a fast server
 * reply doesn't flash it on and off; once shown it stays until every caller
 * has finished.
 */
export const SHOW_DELAY_MS = 300;

export function FloatingLoadingPanel() {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const activeCount = useAppSelector((state) => state.loading.activeCount);
  const message = useAppSelector((state) => state.loading.message);
  const active = activeCount > 0;
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setVisible(true), SHOW_DELAY_MS);
    return () => {
      clearTimeout(timer);
      setVisible(false);
    };
  }, [active]);

  if (!active || !visible) return null;

  return (
    <View style={styles.wrap} pointerEvents="none">
      <View style={styles.panel}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={styles.text}>{message ?? 'Loading…'}</Text>
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    // Centred on screen so it never covers the header title or a screen's buttons.
    wrap: {
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      alignItems: 'center',
      justifyContent: 'center',
      zIndex: 1000,
      elevation: 10,
    },
    panel: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      backgroundColor: colors.surfaceContainerHigh,
      borderRadius: radius.xl,
      paddingVertical: spacing.sm,
      paddingHorizontal: spacing.md,
      shadowColor: '#000',
      shadowOpacity: 0.15,
      shadowRadius: 8,
      shadowOffset: { width: 0, height: 2 },
    },
    text: { ...typography.labelLg, color: colors.onSurface },
  });
