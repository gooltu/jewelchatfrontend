import { useFonts } from 'expo-font';
import { Inter_700Bold } from '@expo-google-fonts/inter';
import { TiroDevanagariHindi_400Regular } from '@expo-google-fonts/tiro-devanagari-hindi';

/**
 * Fonts the Game tab's gift cards need beyond the design system's set
 * (`useAppFonts`): Inter Bold for the rarity badge, and Tiro Devanagari Hindi
 * for a story card's stand-in art (its name in Devanagari) until real
 * illustrations exist. Loaded in App.tsx next to `useAppFonts`.
 */
export const giftFontFamilies = {
  interBold: 'Inter_700Bold',
  devanagari: 'TiroDevanagariHindi_400Regular',
} as const;

export function useGiftFonts() {
  return useFonts({ Inter_700Bold, TiroDevanagariHindi_400Regular });
}
