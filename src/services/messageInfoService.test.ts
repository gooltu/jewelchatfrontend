import { groupReceiptLists } from './messageInfoService';
import type { GroupMember, MessageReceipt } from '../types/chat';

jest.mock('../database/messageRepository', () => ({}));
jest.mock('../database/messageReceiptRepository', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));

const ROOM = 'room1@muclight.jewelchat.net';
const ME = '1@jewelchat.net';

function receipt(member: string, delivered: number | null, read: number | null): MessageReceipt {
  return {
    _ID: 0,
    CHAT_ROOM_JID: ROOM,
    SENDER_MSG_ID: '7',
    MEMBER_JID: member,
    IS_DELIVERED: delivered || read ? 1 : 0,
    TIME_DELIVERED: delivered,
    IS_READ: read ? 1 : 0,
    TIME_READ: read,
  };
}

function member(jid: string): GroupMember {
  return { _ID: 0, GROUP_JID: ROOM, MEMBER_JID: jid, AFFILIATION: 'member' };
}

describe('groupReceiptLists', () => {
  it('splits members into read, delivered and remaining, newest first', () => {
    const lists = groupReceiptLists(
      { CREATOR_JID: ME },
      [
        receipt('2@jewelchat.net', 100, 300),
        receipt('3@jewelchat.net', 110, null),
        receipt('4@jewelchat.net', 120, 400),
        receipt('5@jewelchat.net', 130, null),
      ],
      [ME, '2', '3', '4', '5', '6'].map((n) => member(n.includes('@') ? n : `${n}@jewelchat.net`)),
    );
    expect(lists.readBy.map((r) => r.memberJid)).toEqual(['4@jewelchat.net', '2@jewelchat.net']);
    expect(lists.readBy[0]).toEqual({
      memberJid: '4@jewelchat.net',
      deliveredAt: 120,
      readAt: 400,
    });
    expect(lists.deliveredTo.map((r) => r.memberJid)).toEqual([
      '5@jewelchat.net',
      '3@jewelchat.net',
    ]);
    expect(lists.remaining).toEqual(['6@jewelchat.net']);
  });

  it('never lists the sender, and keeps a member who left after acking', () => {
    const lists = groupReceiptLists(
      { CREATOR_JID: ME },
      [receipt(ME, 100, 100), receipt('9@jewelchat.net', 100, null)],
      [member(ME)],
    );
    expect(lists.readBy).toEqual([]);
    expect(lists.deliveredTo.map((r) => r.memberJid)).toEqual(['9@jewelchat.net']);
    expect(lists.remaining).toEqual([]);
  });

  it('a read receipt with no delivery time still counts as delivered', () => {
    const lists = groupReceiptLists(
      { CREATOR_JID: ME },
      [receipt('2@jewelchat.net', null, 500)],
      [],
    );
    expect(lists.readBy[0]).toEqual({
      memberJid: '2@jewelchat.net',
      deliveredAt: 500,
      readAt: 500,
    });
  });
});
