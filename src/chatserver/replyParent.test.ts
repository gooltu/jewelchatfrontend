import { getMessageBySenderMsgId } from '../database/messageRepository';
import { localReplyParentCreator, resolveReplyParentId } from './replyParent';

jest.mock('react-native-strophe', () => ({
  Strophe: {
    getResourceFromJid: (jid: string) => {
      const i = jid.indexOf('/');
      return i >= 0 ? jid.slice(i + 1) : null;
    },
  },
}));
jest.mock('../database/messageRepository', () => ({ getMessageBySenderMsgId: jest.fn() }));

const ME = '5@jewelchat.net';
const ROOM = 'r1@muclight.jewelchat.net';

describe('localReplyParentCreator', () => {
  it('keeps a 1:1 creator as is', () => {
    expect(
      localReplyParentCreator({
        chatRoomJid: '6@jewelchat.net',
        isGroupMsg: false,
        myJid: ME,
        creator: '6@jewelchat.net',
      }),
    ).toBe('6@jewelchat.net');
  });

  it('maps a group quote of our own message (either form) to our bare JID', () => {
    for (const creator of [ME, `${ROOM}/${ME}`, `${ROOM}/5@JewelChat.net`]) {
      expect(
        localReplyParentCreator({ chatRoomJid: ROOM, isGroupMsg: true, myJid: ME, creator }),
      ).toBe(ME);
    }
  });

  it("maps a group quote of someone else's message (either form) to the occupant JID", () => {
    for (const creator of ['7@jewelchat.net', `${ROOM}/7@jewelchat.net`]) {
      expect(
        localReplyParentCreator({ chatRoomJid: ROOM, isGroupMsg: true, myJid: ME, creator }),
      ).toBe(`${ROOM}/7@jewelchat.net`);
    }
  });
});

describe('resolveReplyParentId', () => {
  beforeEach(() => jest.clearAllMocks());

  it("looks the parent up under this device's form of its creator", async () => {
    (getMessageBySenderMsgId as jest.Mock).mockResolvedValue({ _ID: 41 });
    await expect(
      resolveReplyParentId({
        chatRoomJid: ROOM,
        isGroupMsg: true,
        myJid: ME,
        reply: { id: 'm9', creator: '7@jewelchat.net' },
      }),
    ).resolves.toBe(41);
    expect(getMessageBySenderMsgId).toHaveBeenCalledWith(ROOM, `${ROOM}/7@jewelchat.net`, 'm9');
  });

  it('is null when the parent is not stored here, or there is no reply', async () => {
    (getMessageBySenderMsgId as jest.Mock).mockResolvedValue(null);
    await expect(
      resolveReplyParentId({
        chatRoomJid: '6@jewelchat.net',
        isGroupMsg: false,
        myJid: ME,
        reply: { id: 'x', creator: '6@jewelchat.net' },
      }),
    ).resolves.toBeNull();
    await expect(
      resolveReplyParentId({ chatRoomJid: ROOM, isGroupMsg: true, myJid: ME, reply: null }),
    ).resolves.toBeNull();
    expect(getMessageBySenderMsgId).toHaveBeenCalledTimes(1);
  });
});
