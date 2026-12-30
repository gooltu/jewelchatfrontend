import { useLayoutEffect, useState } from 'react';
import { FlatList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  subTestID,
  type ThemeColors,
  ButtonGhost,
  EmptyState,
  SkeletonRow,
  spacing,
  typography,
} from '@components/design-system';
import { ContactAvatar } from '@components/shared/ContactAvatar';
import { conversationRowTestID } from '@components/shared/testIDs';
import { useBlockedContacts } from '@hooks/useBlockedContacts';
import * as unknownSenderService from '@services/unknownSenderService';
import type { Contact } from '@app-types/chat';
import type { RootScreenProps } from '@navigation/types';
import { conversationDisplayName, formatPhoneNumber } from '../../../utils/contactDisplay';

/**
 * Settings › Blocked contacts: everyone blocked on this device, each with
 * Unblock (which also puts a phonebook contact back on the roster, see
 * unknownSenderService). Blocking itself happens in the chat (its menu or
 * the unknown-sender prompt).
 */
export function BlockedContactsScreen({ navigation }: RootScreenProps<'BlockedContacts'>) {
  const styles = useStyles(makeStyles);
  const { contacts, loading } = useBlockedContacts();
  const [busyJid, setBusyJid] = useState<string | null>(null);

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Blocked contacts' });
  }, [navigation]);

  const unblock = async (jid: string) => {
    setBusyJid(jid);
    try {
      await unknownSenderService.unblockContact(jid);
    } finally {
      setBusyJid(null);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        {Array.from({ length: 3 }).map((_, index) => (
          <SkeletonRow key={index} />
        ))}
      </SafeAreaView>
    );
  }

  if (contacts.length === 0) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <EmptyState
          testID="blocked-contacts.empty"
          title="No blocked contacts"
          description="To block someone, open your chat with them and choose Block from the ⋮ menu."
        />
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <FlatList
        testID="blocked-contacts.list"
        data={contacts}
        keyExtractor={(item) => String(item._ID)}
        renderItem={({ item }) => (
          <BlockedRow contact={item} busy={busyJid === item.JID} onUnblock={() => item.JID && void unblock(item.JID)} />
        )}
      />
    </SafeAreaView>
  );
}

function BlockedRow({ contact, busy, onUnblock }: { contact: Contact; busy: boolean; onUnblock: () => void }) {
  const styles = useStyles(makeStyles);
  const testID = conversationRowTestID('blocked-contacts', contact);
  const name = conversationDisplayName(contact);
  const phone = formatPhoneNumber(contact.CONTACT_NUMBER);
  return (
    <View testID={testID} style={styles.row}>
      <ContactAvatar jid={contact.JID} name={name} size={44} />
      <View style={styles.text}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {phone && phone !== name ? (
          <Text style={styles.phone} numberOfLines={1}>
            {phone}
          </Text>
        ) : null}
      </View>
      <ButtonGhost testID={subTestID(testID, 'unblock')} label="Unblock" onPress={onUnblock} disabled={busy} />
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    row: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingHorizontal: spacing.md,
      paddingVertical: spacing.sm,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    text: { flex: 1, gap: 2 },
    name: { ...typography.bodyLg, color: colors.onSurface },
    phone: { ...typography.labelSm, color: colors.onSurfaceVariant },
  });
