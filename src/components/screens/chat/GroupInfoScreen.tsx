import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { ChevronRight, Crown, UserPlus } from 'lucide-react-native';
import { FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  useStyles,
  type ThemeColors,
  spacing,
  typography,
  IconButton,
  InputField,
  ButtonPrimary,
  ButtonGhost,
  Toast,
} from '@components/design-system';
import { ContactAvatar } from '@components/shared/ContactAvatar';
import { GroupMemberSheet, type GroupMemberSheetMember } from '@components/shared/GroupMemberSheet';
import { groupMemberTestID } from '@components/shared/testIDs';
import { useContact } from '@hooks/useContact';
import { useGroupMembers } from '@hooks/useGroupMembers';
import { useSelectableContacts } from '@hooks/useSelectableContacts';
import { useAppSelector } from '@store/hooks';
import * as chatService from '@services/chatService';
import { resolveGroupMemberDisplayName } from '@services/identityService';
import type { RootScreenProps } from '@navigation/types';
import type { GroupMember } from '@app-types/chat';

export function GroupInfoScreen({ navigation, route }: RootScreenProps<'GroupInfo'>) {
  const { chatRoomJid, title } = route.params;
  const styles = useStyles(makeStyles);
  const myJid = useAppSelector((state) => state.auth.jid);
  const { members } = useGroupMembers(chatRoomJid);
  const { contacts } = useSelectableContacts();

  const [roomName, setRoomName] = useState(title);
  const [nameDraft, setNameDraft] = useState(title);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] = useState<GroupMemberSheetMember | null>(null);

  const { nameByJid, phoneByJid } = useMemo(() => {
    const names = new Map<string, string>();
    const phones = new Map<string, number>();
    for (const contact of contacts) {
      if (!contact.JID) continue;
      if (contact.CONTACT_NAME || contact.PHONEBOOK_CONTACT_NAME) {
        names.set(contact.JID, contact.CONTACT_NAME ?? contact.PHONEBOOK_CONTACT_NAME ?? '');
      }
      if (contact.CONTACT_NUMBER != null) phones.set(contact.JID, Number(contact.CONTACT_NUMBER));
    }
    return { nameByJid: names, phoneByJid: phones };
  }, [contacts]);

  // Members with no local Contact match (never 1-1 contacted) resolve via
  // the game server instead of ever falling back to a raw JID — see
  // services/identityService.ts. Shrinks to a no-op once everything's
  // resolved, since each pass only requests what's still missing.
  const [resolvedNames, setResolvedNames] = useState<Map<string, string>>(new Map());
  useEffect(() => {
    const unresolved = members
      .map((m) => m.MEMBER_JID)
      .filter((jid): jid is string => !!jid && jid !== myJid && !nameByJid.has(jid) && !resolvedNames.has(jid));
    if (unresolved.length === 0) return;

    let cancelled = false;
    void (async () => {
      const entries = await Promise.all(
        unresolved.map(async (jid) => [jid, await resolveGroupMemberDisplayName(jid)] as const),
      );
      if (cancelled) return;
      setResolvedNames((prev) => {
        const next = new Map(prev);
        for (const [jid, name] of entries) next.set(jid, name);
        return next;
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [members, nameByJid, resolvedNames, myJid]);

  const hasLeft = useContact(chatRoomJid)?.IS_GROUP_LEFT === 1;
  const isOwner =
    !hasLeft && members.some((m) => m.MEMBER_JID === myJid && m.AFFILIATION === 'owner');

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Group Info' });
  }, [navigation]);

  const runAction = async (action: () => Promise<void>, failureMessage: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch {
      setError(failureMessage);
    } finally {
      setBusy(false);
    }
  };

  const handleRename = () => {
    const trimmed = nameDraft.trim();
    if (!trimmed || trimmed === roomName) return;
    void runAction(async () => {
      await chatService.renameGroup(chatRoomJid, trimmed);
      setRoomName(trimmed);
    }, "Couldn't rename the group. Check your connection and try again.");
  };

  const handlePromote = (memberJid: string) =>
    void runAction(
      () => chatService.promoteMember(chatRoomJid, memberJid),
      "Couldn't promote this member. Check your connection and try again.",
    );
  const handleDemote = (memberJid: string) =>
    void runAction(
      () => chatService.demoteMember(chatRoomJid, memberJid),
      "Couldn't demote this member. Check your connection and try again.",
    );
  const handleRemove = (memberJid: string) =>
    void runAction(
      () => chatService.removeMember(chatRoomJid, memberJid),
      "Couldn't remove this member. Check your connection and try again.",
    );

  const handleLeave = () =>
    void runAction(async () => {
      if (!myJid) return;
      await chatService.leaveGroup(chatRoomJid, myJid);
      // Back to the chat, which now shows "You left the group" read-only.
      navigation.goBack();
    }, "Couldn't leave the group. Check your connection and try again.");

  const handleDestroy = () =>
    void runAction(async () => {
      await chatService.destroyGroup(chatRoomJid);
      navigation.goBack();
    }, "Couldn't delete the group. Check your connection and try again.");

  const renderMember = ({ item }: { item: GroupMember }) => {
    const jid = item.MEMBER_JID ?? '';
    const isSelf = jid === myJid;
    const name = isSelf ? 'myself' : nameByJid.get(jid) ?? resolvedNames.get(jid) ?? jid;
    const isMemberOwner = item.AFFILIATION === 'owner';
    const rowTestID = groupMemberTestID(item.MEMBER_JID, item._ID);

    return (
      <Pressable
        testID={rowTestID}
        style={({ pressed }) => [styles.memberRow, pressed && styles.memberRowPressed]}
        accessibilityRole="button"
        onPress={() =>
          setSelectedMember({ jid, name, phone: phoneByJid.get(jid) ?? null, isOwner: isMemberOwner })
        }
      >
        <ContactAvatar jid={jid} name={name} />
        <View style={styles.memberBody}>
          <Text testID={`${rowTestID}.name`} style={[typography.headlineMd, styles.memberName]} numberOfLines={1}>
            {name}
          </Text>
          {isMemberOwner && (
            <View testID={`${rowTestID}.owner`} style={styles.ownerBadge}>
              <Crown size={12} color={styles.ownerBadgeText.color} />
              <Text style={styles.ownerBadgeText}>Owner</Text>
            </View>
          )}
        </View>
        {isOwner && !isSelf && <ChevronRight size={18} color={styles.ownerBadgeText.color} />}
      </Pressable>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <View style={styles.section}>
        <Text style={styles.sectionTitle}>Group name</Text>
        {isOwner ? (
          <View style={styles.renameRow}>
            <View style={styles.renameInput}>
              <InputField testID="group-info.rename" value={nameDraft} onChangeText={setNameDraft} />
            </View>
            <ButtonPrimary testID="group-info.rename-save" label="Save" onPress={handleRename} disabled={busy || !nameDraft.trim() || nameDraft.trim() === roomName} />
          </View>
        ) : (
          <Text testID="group-info.name" style={[typography.headlineMd, styles.roomName]}>{roomName}</Text>
        )}
      </View>

      <View style={styles.section}>
        <View style={styles.membersHeader}>
          <Text testID="group-info.member-count" style={styles.sectionTitle}>{members.length} member{members.length === 1 ? '' : 's'}</Text>
          {isOwner && (
            <IconButton
              testID="group-info.add-members"
              icon={UserPlus}
              onPress={() => navigation.navigate('SelectGroupMembers', { mode: 'add', existingGroupJid: chatRoomJid })}
            />
          )}
        </View>
      </View>

      <FlatList
        data={members}
        keyExtractor={(item) => String(item._ID)}
        renderItem={renderMember}
        contentContainerStyle={styles.listContent}
      />

      <View style={styles.footer}>
        {hasLeft ? (
          <Text testID="group-info.left" style={styles.sectionTitle}>{"You're no longer a member of this group"}</Text>
        ) : (
          <>
            <ButtonGhost testID="group-info.leave" label="Leave group" onPress={handleLeave} disabled={busy} />
            {isOwner && <ButtonGhost testID="group-info.delete" label="Delete group" onPress={handleDestroy} disabled={busy} />}
          </>
        )}
      </View>

      <GroupMemberSheet
        testID="group-info.member-sheet"
        member={selectedMember}
        canManage={isOwner && !!selectedMember && selectedMember.jid !== myJid}
        busy={busy}
        onClose={() => setSelectedMember(null)}
        onRemove={handleRemove}
        onMakeOwner={handlePromote}
        onRemoveOwner={handleDemote}
      />

      {error ? (
        <View style={styles.toastWrap}>
          <Toast testID="group-info.error" variant="error" title="Something went wrong" description={error} persist />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    section: { paddingHorizontal: spacing.lg, paddingVertical: spacing.md },
    sectionTitle: { ...typography.labelLg, color: colors.onSurfaceVariant, marginBottom: spacing.sm },
    roomName: { color: colors.onSurface },
    renameRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
    renameInput: { flex: 1 },
    membersHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
    listContent: { paddingHorizontal: spacing.lg, paddingBottom: spacing.lg },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm + 2,
      paddingVertical: spacing.sm,
      minHeight: 44,
    },
    memberBody: { flex: 1, justifyContent: 'center', gap: 2 },
    memberName: { color: colors.onSurface },
    ownerBadge: { flexDirection: 'row', alignItems: 'center', gap: 4 },
    ownerBadgeText: { ...typography.labelSm, color: colors.onSurfaceVariant },
    memberRowPressed: { opacity: 0.6 },
    footer: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      gap: spacing.sm,
      borderTopWidth: StyleSheet.hairlineWidth,
      borderTopColor: colors.outlineVariant,
    },
    toastWrap: { paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  });
