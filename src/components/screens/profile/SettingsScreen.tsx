import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Ban, ChevronRight, FileText, Images, MessageSquareText, Phone, ReceiptText, ShieldCheck, Sparkles, Trash2, User } from 'lucide-react-native';
import type { LucideIcon, LucideProps } from 'lucide-react-native';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  useThemeColors,
  type ThemeColors,
  ButtonGhost,
  ButtonPrimary,
  InputField,
  spacing,
  states,
  typography,
} from '@components/design-system';
import { useAppDispatch, useAppSelector } from '@store/hooks';
import { setThemeMode, type ThemeMode } from '@store/slices/themeSlice';
import { useUserProfile } from '@hooks/useUserProfile';
import { useAutoSave, type AutoSaveState } from '@hooks/useAutoSave';
import { useBlockedContacts } from '@hooks/useBlockedContacts';
import * as authService from '@services/authService';
import { useJewelAi } from '@hooks/useJewelAi';
import * as mediaVisibilityService from '@services/mediaVisibilityService';
import { formatPhoneNumber } from '../../../utils/contactDisplay';
import { openLegalLink, type LegalLink } from '../../../utils/legalLinks';
import type { RootScreenProps } from '@navigation/types';

const SHOW_APPEARANCE = false;
const MAX_NAME_LENGTH = 50;
const MAX_STATUS_LENGTH = 140;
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
  const { enabled: jewelAiEnabled } = useJewelAi();
  const userIdStr = useAppSelector((state) => state.auth.userId);
  const displayName = useAppSelector((state) => state.auth.displayName);
  const saveToGallery = useAppSelector((state) => state.mediaVisibility.saveToGallery);
  const { contacts: blockedContacts } = useBlockedContacts();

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

  const [status, setStatus] = useState('');
  const [savedStatus, setSavedStatus] = useState('');
  const statusHydrated = useRef(false);
  const statusDirtyRef = useRef(false);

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

  useEffect(() => {
    if (statusHydrated.current || !profileUser) return;
    statusHydrated.current = true;
    if (!statusDirtyRef.current) {
      const fetchedStatus = (profileUser.status ?? '').slice(0, MAX_STATUS_LENGTH);
      setSavedStatus(fetchedStatus);
      setStatus(fetchedStatus);
    }
  }, [profileUser]);

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Settings' });
  }, [navigation]);

  const nameAutoSave = useAutoSave({
    value: name.trim(),
    savedValue: savedName,
    save: authService.saveProfileName,
    isValid: (value) => value.length > 0,
  });
  const statusAutoSave = useAutoSave({
    value: status.trim(),
    savedValue: savedStatus.trim(),
    save: authService.saveProfileStatus,
  });
  const flushName = nameAutoSave.flush;
  const flushStatus = statusAutoSave.flush;

  // Another screen pushed on top (unmount and backgrounding are handled in the hook).
  useEffect(
    () =>
      navigation.addListener('blur', () => {
        void flushName();
        void flushStatus();
      }),
    [navigation, flushName, flushStatus],
  );

  const formattedPhone = formatPhoneNumber(storedPhone ?? profileUser?.phone) ?? '—';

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

        <View style={styles.fieldSection}>
          <Text style={styles.fieldLabel}>Name</Text>
          <InputField
            testID="settings.name"
            icon={User}
            placeholder="Your name"
            autoCapitalize="words"
            returnKeyType="done"
            maxLength={MAX_NAME_LENGTH}
            value={name}
            onChangeText={(text) => {
              setName(text);
              nameDirtyRef.current = true;
            }}
            onSubmitEditing={() => void flushName()}
            onBlur={() => void flushName()}
          />
          <FieldFooter
            testID="settings.name"
            length={name.length}
            max={MAX_NAME_LENGTH}
            saveState={nameAutoSave.state}
            error={name.trim().length === 0 ? "Name can't be empty" : nameAutoSave.error}
            onRetry={() => void flushName()}
          />
        </View>

        <View style={styles.fieldSection}>
          <Text style={styles.fieldLabel}>Status</Text>
          <InputField
            testID="settings.status"
            icon={TopAlignedStatusIcon}
            placeholder="What's on your mind?"
            multiline
            maxLength={MAX_STATUS_LENGTH}
            style={styles.statusInput}
            value={status}
            onChangeText={(text) => {
              setStatus(text);
              statusDirtyRef.current = true;
            }}
            onBlur={() => void flushStatus()}
          />
          <FieldFooter
            testID="settings.status"
            length={status.length}
            max={MAX_STATUS_LENGTH}
            saveState={statusAutoSave.state}
            error={statusAutoSave.error}
            onRetry={() => void flushStatus()}
          />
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

        <Text style={styles.sectionTitle}>Purchases</Text>
        <Pressable
          testID="settings.transaction-history"
          accessibilityRole="button"
          onPress={() => navigation.navigate('TransactionHistory')}
          style={({ pressed }) => [styles.linkRow, pressed && { opacity: states.pressedOpacity }]}
        >
          <ReceiptText size={20} color={colors.onSurface} strokeWidth={2} />
          <Text style={[styles.linkLabel, { color: colors.onSurface }]}>Transaction history</Text>
          <ChevronRight size={18} color={colors.onSurfaceVariant} />
        </Pressable>
        <Text style={styles.linkCaption}>Diamonds and coins you bought, with their Google Play order ids.</Text>
        {jewelAiEnabled ? (
          <>
            <Pressable
              testID="settings.ai-wallet"
              accessibilityRole="button"
              onPress={() => navigation.navigate('AiWallet')}
              style={({ pressed }) => [styles.linkRow, pressed && { opacity: states.pressedOpacity }]}
            >
              <Sparkles size={20} color={colors.onSurface} strokeWidth={2} />
              <Text style={[styles.linkLabel, { color: colors.onSurface }]}>AI credits</Text>
              <ChevronRight size={18} color={colors.onSurfaceVariant} />
            </Pressable>
            <Text style={styles.linkCaption}>Jewel AI answers you won, by model, and when they expire.</Text>
          </>
        ) : null}

        <Text style={styles.sectionTitle}>Privacy & account</Text>
        <Pressable
          testID="settings.blocked-contacts"
          accessibilityRole="button"
          onPress={() => navigation.navigate('BlockedContacts')}
          style={({ pressed }) => [styles.linkRow, pressed && { opacity: states.pressedOpacity }]}
        >
          <Ban size={20} color={colors.onSurface} strokeWidth={2} />
          <Text style={[styles.linkLabel, { color: colors.onSurface }]}>Blocked contacts</Text>
          {blockedContacts.length > 0 && (
            <Text testID="settings.blocked-contacts.count" style={styles.linkCount}>
              {blockedContacts.length}
            </Text>
          )}
          <ChevronRight size={18} color={colors.onSurfaceVariant} />
        </Pressable>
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

/**
 * InputField centres its icon vertically, which in a multi-line field puts it
 * mid-box. This pins it to the top-left instead, level with the first line:
 * the input's 8px top padding + (24px line height - 20px icon) / 2.
 */
const TopAlignedStatusIcon = ((props: LucideProps) => (
  <MessageSquareText {...props} style={[props.style, { alignSelf: 'flex-start', marginTop: 10 }]} />
)) as LucideIcon;

interface FieldFooterProps {
  testID: string;
  length: number;
  max: number;
  saveState: AutoSaveState;
  /** Shown in place of the save state; tapping it retries the save. */
  error: string | null;
  onRetry: () => void;
}

/** Under an autosaved field: "Saving…" / "Saved" / an error on the left, "12/50" on the right. */
function FieldFooter({ testID, length, max, saveState, error, onRetry }: FieldFooterProps) {
  const styles = useStyles(makeStyles);
  const colors = useThemeColors();
  const failed = saveState === 'error';
  const showError = Boolean(error) && saveState !== 'saving';
  const label = showError
    ? failed
      ? `Couldn't save. Tap to retry`
      : error
    : saveState === 'saving'
      ? 'Saving…'
      : saveState === 'saved'
        ? 'Saved'
        : '';
  return (
    <View style={styles.footer}>
      <Pressable
        testID={`${testID}.save-state`}
        disabled={!failed}
        onPress={onRetry}
        accessibilityRole={failed ? 'button' : undefined}
        accessibilityLiveRegion="polite"
        style={styles.footerStateWrap}
      >
        <Text style={[styles.footerText, showError && { color: colors.error }]}>{label}</Text>
      </Pressable>
      <Text
        testID={`${testID}.count`}
        accessibilityLabel={`${length} of ${max} characters used`}
        style={[styles.footerText, length >= max && { color: colors.error }]}
      >
        {length}/{max}
      </Text>
    </View>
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
    fieldSection: {
      paddingHorizontal: spacing.md,
      paddingTop: spacing.md,
      paddingBottom: spacing.sm,
      gap: spacing.xs,
    },
    statusInput: { minHeight: 72, maxHeight: 140, textAlignVertical: 'top' },
    footer: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginTop: spacing.xs,
    },
    footerStateWrap: { flex: 1 },
    footerText: { ...typography.labelSm, color: colors.onSurfaceVariant },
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
    linkCount: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    linkCaption: {
      ...typography.labelSm,
      color: colors.onSurfaceVariant,
      paddingHorizontal: spacing.md,
      paddingTop: spacing.sm,
    },
  });
