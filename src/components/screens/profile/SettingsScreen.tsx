import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronRight, FileText, Images, Phone, ShieldCheck, Trash2, User } from 'lucide-react-native';
import type { LucideIcon } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  ButtonGhost,
  ButtonPrimary,
  InputField,
  Toast,
  spacing,
  states,
  typography,
} from '@components/design-system';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { setThemeMode, type ThemeMode } from '@store/slices/themeSlice';
import { useUserProfile } from '@hooks/useUserProfile';
import * as authService from '@services/authService';
import * as mediaVisibilityService from '@services/mediaVisibilityService';
import { formatPhoneNumber } from '../../../utils/contactDisplay';
import { openLegalLink, type LegalLink } from '../../../utils/legalLinks';
import type { RootScreenProps } from '@navigation/types';

const SHOW_APPEARANCE = false;
const MAX_NAME_LENGTH = 50;
const THEME_MODES: ThemeMode[] = ['light', 'dark', 'system'];

interface LinkRow {
  key: LegalLink;
  label: string;
  icon: LucideIcon;
  testID: string;
  destructive?: boolean;
}

const LEGAL_ROWS: LinkRow[] = [
  { key: 'privacy', label: 'Privacy Policy', icon: ShieldCheck, testID: 'settings.privacy-policy' },
  { key: 'terms', label: 'Terms of Service', icon: FileText, testID: 'settings.terms' },
  { key: 'deleteAccount', label: 'Delete account', icon: Trash2, testID: 'settings.delete-account', destructive: true },
];

/** Pushed from the Profile tab's "Settings" quick-action tile. */
export function SettingsScreen({ navigation }: RootScreenProps<'Settings'>) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const dispatch = useAppDispatch();
  const currentMode = useAppSelector((state) => state.theme.mode);
  const userIdStr = useAppSelector((state) => state.auth.userId);
  const displayName = useAppSelector((state) => state.auth.displayName);
  const saveToGallery = useAppSelector((state) => state.mediaVisibility.saveToGallery);

  const numericUserId = userIdStr ? Number(userIdStr) : null;
  const { user: profileUser } = useUserProfile(
    numericUserId !== null && Number.isFinite(numericUserId) ? numericUserId : null,
  );

  const [storedPhone, setStoredPhone] = useState<string | null>(null);
  const initialName = authService.isUnsetName(displayName) ? '' : (displayName ?? '');
  const [name, setName] = useState(initialName);
  const [savedName, setSavedName] = useState(initialName);
  const hydratedFromProfile = useRef(false);
  const nameDirtyRef = useRef(false);
  const [savingName, setSavingName] = useState(false);
  const [saveFeedback, setSaveFeedback] = useState<{ variant: 'success' | 'error'; title: string; description?: string } | null>(null);

  useEffect(() => {
    let active = true;
    void authService.getStoredPhone().then((phone) => {
      if (active && phone) setStoredPhone(phone);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const fetchedName = profileUser?.name;
    if (hydratedFromProfile.current || !fetchedName || authService.isUnsetName(fetchedName)) return;
    hydratedFromProfile.current = true;
    if (!nameDirtyRef.current) {
      setSavedName(fetchedName);
      setName(fetchedName);
    }
  }, [profileUser?.name]);

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Settings' });
  }, [navigation]);

  const formattedPhone = formatPhoneNumber(storedPhone ?? profileUser?.phone) ?? '—';
  const trimmedName = name.trim();
  const canSaveName = !savingName && trimmedName.length > 0 && trimmedName !== savedName;

  const handleSaveName = async () => {
    if (!canSaveName) return;
    setSavingName(true);
    setSaveFeedback(null);
    try {
      await authService.saveProfileName(trimmedName);
      hydratedFromProfile.current = true;
      nameDirtyRef.current = false;
      setName(trimmedName);
      setSavedName(trimmedName);
      setSaveFeedback({ variant: 'success', title: 'Name updated' });
    } catch (err) {
      setSaveFeedback({
        variant: 'error',
        title: 'Could not save name',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setSavingName(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.sectionTitle}>Account</Text>
        <View style={styles.readOnlyRow}>
          <Phone size={20} color={colors.onSurfaceVariant} strokeWidth={2} />
          <View style={styles.readOnlyTextWrap}>
            <Text style={styles.fieldLabel}>Phone number</Text>
            <Text testID="settings.phone" style={styles.readOnlyValue}>
              {formattedPhone}
            </Text>
          </View>
        </View>

        <View style={styles.nameSection}>
          <Text style={styles.fieldLabel}>Name</Text>
          <View style={styles.nameRow}>
            <View style={styles.nameInputWrap}>
              <InputField
                testID="settings.name"
                icon={User}
                placeholder="Your name"
                autoCapitalize="words"
                maxLength={MAX_NAME_LENGTH}
                value={name}
                onChangeText={(text) => {
                  setName(text);
                  nameDirtyRef.current = true;
                  if (saveFeedback) setSaveFeedback(null);
                }}
                onSubmitEditing={() => void handleSaveName()}
              />
            </View>
            <ButtonPrimary
              testID="settings.save-name"
              label="Save"
              onPress={() => void handleSaveName()}
              disabled={!canSaveName}
            />
          </View>
          {saveFeedback ? (
            <View style={styles.toastWrap}>
              <Toast
                variant={saveFeedback.variant}
                title={saveFeedback.title}
                description={saveFeedback.description}
                onDismiss={() => setSaveFeedback(null)}
              />
            </View>
          ) : null}
        </View>

        {SHOW_APPEARANCE && (
          <View style={styles.section}>
            <Text style={styles.sectionTitle}>Appearance</Text>
            <View style={styles.row}>
              {THEME_MODES.map((mode) => (
                <View key={mode} style={styles.modeButton}>
                  <ButtonGhost
                    label={mode[0].toUpperCase() + mode.slice(1)}
                    onPress={() => dispatch(setThemeMode(mode))}
                    disabled={currentMode === mode}
                  />
                </View>
              ))}
            </View>
          </View>
        )}

        <Text style={styles.sectionTitle}>Chats</Text>
        <View style={styles.linkRow}>
          <Images size={20} color={colors.onSurface} strokeWidth={2} />
          <Text style={[styles.linkLabel, { color: colors.onSurface }]}>Media visibility</Text>
          <Switch
            testID="settings.media-visibility"
            value={saveToGallery}
            onValueChange={(enabled) => void mediaVisibilityService.setSaveToGallery(enabled)}
            trackColor={{ true: colors.primary, false: colors.outlineVariant }}
            thumbColor={saveToGallery ? colors.primaryContainer : colors.onSurfaceVariant}
            accessibilityLabel="Media visibility"
          />
        </View>
        <Text style={styles.linkCaption}>
          Save received photos and videos to the JewelChat album in your gallery when you open them.
        </Text>

        <Text style={styles.sectionTitle}>Privacy & account</Text>
        {LEGAL_ROWS.map((row) => {
          const Icon = row.icon;
          const tint = row.destructive ? colors.error : colors.onSurface;
          return (
            <Pressable
              key={row.key}
              testID={row.testID}
              accessibilityRole="link"
              onPress={() => openLegalLink(row.key)}
              style={({ pressed }) => [styles.linkRow, pressed && { opacity: states.pressedOpacity }]}
            >
              <Icon size={20} color={tint} strokeWidth={2} />
              <Text style={[styles.linkLabel, { color: tint }]}>{row.label}</Text>
              <ChevronRight size={18} color={colors.onSurfaceVariant} />
            </Pressable>
          );
        })}
        <Text style={styles.linkCaption}>
          Deleting your account permanently removes your profile, jewels, game progress and server chat history. Requests
          are processed within 7 days.
        </Text>

        <View style={styles.section}>
          <ButtonPrimary label="Sign out" onPress={() => void authService.logout()} />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingBottom: spacing.xl },
    sectionTitle: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      textTransform: 'uppercase',
      paddingHorizontal: spacing.md,
      paddingTop: spacing.lg,
      paddingBottom: spacing.sm,
    },
    readOnlyRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    readOnlyTextWrap: { flex: 1, gap: spacing.xs },
    fieldLabel: { ...typography.labelSm, color: colors.onSurfaceVariant },
    readOnlyValue: { ...typography.bodyLg, color: colors.onSurface },
    nameSection: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      gap: spacing.xs,
    },
    nameRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
    },
    nameInputWrap: { flex: 1 },
    toastWrap: { marginTop: spacing.sm },
    section: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
    row: { flexDirection: 'row', gap: spacing.sm },
    modeButton: { flex: 1 },
    linkRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    linkLabel: { ...typography.bodyMd, flex: 1 },
    linkCaption: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
    },
  });
