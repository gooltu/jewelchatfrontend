import { useEffect, useState } from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Crown, ShieldMinus, UserMinus } from 'lucide-react-native';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  radius,
  spacing,
  typography,
} from '@components/design-system';
import { ContactAvatar } from '@components/shared/ContactAvatar';
import { resolveGroupMemberPhone } from '@services/identityService';
import { formatPhoneNumber } from '../../utils/contactDisplay';

export interface GroupMemberSheetMember {
  jid: string;
  name: string;
  /** Phone from the local phonebook match, if any; otherwise looked up. */
  phone: number | null;
  isOwner: boolean;
}

interface GroupMemberSheetProps {
  member: GroupMemberSheetMember | null;
  /** Show Remove / Make owner. Only the group's owner can, and never on themself. */
  canManage: boolean;
  busy: boolean;
  onClose: () => void;
  onRemove: (jid: string) => void;
  onMakeOwner: (jid: string) => void;
  onRemoveOwner: (jid: string) => void;
  /** Root id; children `.name`, `.phone`, `.remove`, `.make-owner`/`.remove-owner`, `.backdrop`. */
  testID?: string;
}

/**
 * Bottom sheet opened by tapping a member on Group Info: the member's photo,
 * name and phone number, then the owner's actions on them. Same Modal pattern
 * as ConversationActionSheet (the design system has no sheet primitive).
 */
export function GroupMemberSheet({
  member,
  canManage,
  busy,
  onClose,
  onRemove,
  onMakeOwner,
  onRemoveOwner,
  testID,
}: GroupMemberSheetProps) {
  const styles = useStyles(makeStyles);
  const insets = useSafeAreaInsets();
  // Keyed by JID so a lookup for the previous member never shows on the next.
  const [lookedUp, setLookedUp] = useState<{ jid: string; phone: number | null } | null>(null);

  const jid = member?.jid ?? null;
  const knownPhone = member?.phone ?? null;
  useEffect(() => {
    if (!jid || knownPhone != null) return;
    let cancelled = false;
    void resolveGroupMemberPhone(jid).then((phone) => {
      if (!cancelled) setLookedUp({ jid, phone });
    });
    return () => {
      cancelled = true;
    };
  }, [jid, knownPhone]);

  if (!member) return null;
  const lookedUpPhone = lookedUp?.jid === member.jid ? lookedUp.phone : null;
  const phoneText = formatPhoneNumber(member.phone ?? lookedUpPhone);

  const act = (action: (jid: string) => void) => () => {
    if (busy) return;
    onClose();
    action(member.jid);
  };

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <Pressable testID={subTestID(testID, 'backdrop')} style={styles.backdrop} onPress={onClose} />
      <View
        testID={testID}
        style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, spacing.lg) }]}
      >
        <View style={styles.handle} />
        <View style={styles.profile}>
          <ContactAvatar jid={member.jid} name={member.name} size={88} />
          <Text
            testID={subTestID(testID, 'name')}
            style={[typography.headlineMd, styles.name]}
            numberOfLines={2}
          >
            {member.name}
          </Text>
          {phoneText ? (
            <Text testID={subTestID(testID, 'phone')} style={[typography.bodyMd, styles.phone]}>
              {phoneText}
            </Text>
          ) : null}
          {member.isOwner ? (
            <View style={styles.ownerBadge}>
              <Crown size={12} color={styles.phone.color} />
              <Text style={[typography.labelSm, styles.phone]}>Owner</Text>
            </View>
          ) : null}
        </View>

        {canManage ? (
          <View style={styles.actions}>
            <ActionRow
              testID={subTestID(testID, 'remove')}
              icon={UserMinus}
              label="Remove member"
              destructive
              disabled={busy}
              onPress={act(onRemove)}
            />
            {member.isOwner ? (
              <ActionRow
                testID={subTestID(testID, 'remove-owner')}
                icon={ShieldMinus}
                label="Remove as owner"
                disabled={busy}
                onPress={act(onRemoveOwner)}
              />
            ) : (
              <ActionRow
                testID={subTestID(testID, 'make-owner')}
                icon={Crown}
                label="Make owner"
                disabled={busy}
                onPress={act(onMakeOwner)}
              />
            )}
          </View>
        ) : null}
      </View>
    </Modal>
  );
}

function ActionRow({
  icon: Icon,
  label,
  destructive,
  disabled,
  onPress,
  testID,
}: {
  icon: typeof Crown;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
  onPress: () => void;
  testID?: string;
}) {
  const styles = useStyles(makeStyles);
  const color = destructive ? styles.destructiveColor.color : styles.rowLabel.color;
  return (
    <Pressable
      testID={testID}
      style={[styles.row, disabled && styles.disabled]}
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="button"
    >
      <Icon size={20} color={color} />
      <Text style={[typography.bodyMd, { color }]}>{label}</Text>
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
    },
    handle: {
      alignSelf: 'center',
      width: 36,
      height: 4,
      borderRadius: 2,
      backgroundColor: colors.outline,
      marginVertical: spacing.sm,
    },
    profile: { alignItems: 'center', gap: spacing.xs, paddingVertical: spacing.md },
    name: { color: colors.onSurface, textAlign: 'center', marginTop: spacing.sm },
    phone: { color: colors.onSurfaceVariant },
    ownerBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    actions: {
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.outlineVariant,
      paddingTop: spacing.xs,
    },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.md,
    },
    rowLabel: { color: colors.onSurface },
    destructiveColor: { color: colors.error },
    disabled: { opacity: 0.5 },
  });
