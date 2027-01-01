import { useLayoutEffect, useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Check, CheckCheck, Clock, type LucideIcon } from 'lucide-react-native';
import {
  EmptyState,
  useStyles,
  subTestID,
  type ThemeColors,
  spacing,
  typography,
} from '@components/design-system';
import { ContactAvatar } from '@components/shared/ContactAvatar';
import { useDisplayName } from '@hooks/useDisplayName';
import { useMessageInfo } from '@hooks/useMessageInfo';
import { useAppSelector } from '@store/hooks';
import type { MemberReceiptInfo } from '@services/messageInfoService';
import type { RootScreenProps } from '@navigation/types';
import { MessageBubbleRow } from './ChatDetailScreen';
import { useMessageLinks } from './useMessageLinks';
import { formatReceiptTime } from '../../../utils/receiptTime';

const noop = () => {};

/**
 * Message info for one of our own messages (selection bar › Info): the
 * bubble, when it was sent, and when it was delivered and read. A 1:1
 * message has one time each; a group message lists members under "Read by",
 * "Delivered to" and "Remaining" (current members with no receipt yet).
 * Updates live as receipts arrive (useMessageInfo).
 */
export function MessageInfoScreen({ navigation, route }: RootScreenProps<'MessageInfo'>) {
  const { messageId, chatRoomJid, isGroup, chatTitle } = route.params;
  const styles = useStyles(makeStyles);
  const myJid = useAppSelector((state) => state.auth.jid);
  const info = useMessageInfo(messageId, chatRoomJid, isGroup);
  const { linkProps } = useMessageLinks(navigation, chatRoomJid);
  const [expandedMessageIds] = useState(() => new Set<number>());

  useLayoutEffect(() => {
    navigation.setOptions({ title: 'Message info' });
  }, [navigation]);

  if (info === undefined) return <SafeAreaView style={styles.container} edges={['bottom']} />;
  if (info === null) {
    return (
      <SafeAreaView style={styles.container} edges={['bottom']}>
        <EmptyState
          testID="message-info.gone"
          title="Message deleted"
          description="This message is no longer on this phone."
        />
      </SafeAreaView>
    );
  }

  const { message, status, readBy, deliveredTo, remaining } = info;
  const sentLabel =
    status === 'failed' ? 'Not sent' : status === 'pending' ? 'Waiting to send' : undefined;

  return (
    <SafeAreaView style={styles.container} edges={['bottom']}>
      <ScrollView testID="message-info" contentContainerStyle={styles.content}>
        <View testID="message-info.bubble" style={styles.bubbleArea}>
          <MessageBubbleRow
            message={message}
            chatRoomJid={chatRoomJid}
            myJid={myJid}
            isGroup={isGroup}
            peerName={chatTitle}
            onJewelCapped={noop}
            navigation={navigation}
            onReply={noop}
            expandedMessageIds={expandedMessageIds}
            linkProps={linkProps}
            selectionMode={false}
            selected={false}
            onToggleSelected={noop}
            highlighted={false}
            onJumpToMessage={noop}
            canReact={false}
            preview
          />
        </View>

        <View style={styles.section}>
          <ReceiptRow
            testID="message-info.sent"
            icon={sentLabel ? Clock : Check}
            label="Sent"
            value={sentLabel ?? timeOrDash(message.TIME_SUBMITTED ?? message.CREATED_TIME)}
          />
          {isGroup ? null : (
            <>
              <ReceiptRow
                testID="message-info.delivered"
                icon={CheckCheck}
                label="Delivered"
                value={message.IS_DELIVERED ? timeOrDash(message.TIME_DELIVERED) : '—'}
              />
              <ReceiptRow
                testID="message-info.read"
                icon={CheckCheck}
                highlight
                label="Read"
                value={message.IS_READ ? timeOrDash(message.TIME_READ) : '—'}
              />
            </>
          )}
        </View>

        {isGroup ? (
          <>
            <MemberSection
              testID="message-info.read-by"
              title="Read by"
              icon={CheckCheck}
              highlight
              members={readBy}
              timeOf={(m) => m.readAt}
            />
            <MemberSection
              testID="message-info.delivered-to"
              title="Delivered to"
              icon={CheckCheck}
              members={deliveredTo}
              timeOf={(m) => m.deliveredAt}
            />
            {remaining.length > 0 ? (
              <View testID="message-info.remaining" style={styles.section}>
                <Text style={styles.sectionTitle}>Remaining · {remaining.length}</Text>
                {remaining.map((jid) => (
                  <MemberRow
                    key={jid}
                    jid={jid}
                    testID={memberTestID('message-info.remaining', jid)}
                  />
                ))}
              </View>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function timeOrDash(epochMs: number | null | undefined): string {
  return epochMs ? formatReceiptTime(epochMs) : '—';
}

/** `<section>.member.<userId>`: the JID's node, the same on every device. */
function memberTestID(section: string, jid: string): string {
  return `${section}.member.${jid.split('@')[0]}`;
}

function ReceiptRow({
  icon: Icon,
  label,
  value,
  highlight,
  testID,
}: {
  icon: LucideIcon;
  label: string;
  value: string;
  /** Read ticks take the bubble's read-receipt colour (blue). */
  highlight?: boolean;
  testID: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View testID={testID} style={styles.receiptRow}>
      <Icon size={20} color={highlight ? styles.readIcon.color : styles.icon.color} />
      <Text style={styles.receiptLabel}>{label}</Text>
      <Text testID={subTestID(testID, 'time')} style={styles.receiptTime}>
        {value}
      </Text>
    </View>
  );
}

function MemberSection({
  title,
  icon: Icon,
  highlight,
  members,
  timeOf,
  testID,
}: {
  title: string;
  icon: LucideIcon;
  highlight?: boolean;
  members: MemberReceiptInfo[];
  timeOf: (member: MemberReceiptInfo) => number | null;
  testID: string;
}) {
  const styles = useStyles(makeStyles);
  return (
    <View testID={testID} style={styles.section}>
      <View style={styles.sectionHeader}>
        <Icon size={18} color={highlight ? styles.readIcon.color : styles.icon.color} />
        <Text style={[styles.sectionTitle, styles.sectionTitleInline]}>
          {title} · {members.length}
        </Text>
      </View>
      {members.length === 0 ? (
        <Text testID={subTestID(testID, 'none')} style={styles.none}>
          No one yet
        </Text>
      ) : (
        members.map((m) => (
          <MemberRow
            key={m.memberJid}
            jid={m.memberJid}
            time={timeOrDash(timeOf(m))}
            testID={memberTestID(testID, m.memberJid)}
          />
        ))
      )}
    </View>
  );
}

function MemberRow({ jid, time, testID }: { jid: string; time?: string; testID: string }) {
  const styles = useStyles(makeStyles);
  const name = useDisplayName(jid) ?? jid.split('@')[0];
  return (
    <View testID={testID} style={styles.memberRow}>
      <ContactAvatar jid={jid} name={name} size={40} />
      <View style={styles.memberBody}>
        <Text testID={subTestID(testID, 'name')} style={styles.memberName} numberOfLines={1}>
          {name}
        </Text>
        {time ? (
          <Text testID={subTestID(testID, 'time')} style={styles.memberTime}>
            {time}
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const makeStyles = (colors: ThemeColors) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.surface },
    content: { paddingBottom: spacing.xl },
    bubbleArea: {
      paddingHorizontal: spacing.gutterChat,
      paddingVertical: spacing.lg,
      backgroundColor: colors.surfaceContainerLow,
    },
    section: {
      paddingHorizontal: spacing.lg,
      paddingVertical: spacing.md,
      borderBottomWidth: StyleSheet.hairlineWidth,
      borderBottomColor: colors.outlineVariant,
    },
    sectionHeader: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      marginBottom: spacing.sm,
    },
    sectionTitle: {
      ...typography.labelLg,
      color: colors.onSurfaceVariant,
      marginBottom: spacing.sm,
    },
    sectionTitleInline: { marginBottom: 0 },
    receiptRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      minHeight: 44,
    },
    receiptLabel: { ...typography.bodyLg, color: colors.onSurface, flex: 1 },
    receiptTime: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    icon: { color: colors.onSurfaceVariant },
    readIcon: { color: colors.readReceipt },
    none: { ...typography.bodyMd, color: colors.onSurfaceVariant },
    memberRow: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.md,
      paddingVertical: spacing.sm,
    },
    memberBody: { flex: 1, gap: 2 },
    memberName: { ...typography.bodyLg, color: colors.onSurface },
    memberTime: { ...typography.labelSm, color: colors.onSurfaceVariant },
  });
