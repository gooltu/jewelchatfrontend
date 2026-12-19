import { getMessageBySenderMsgId } from '../database/messageRepository';
import { resolveReplyParentLocalId } from './stropheEvents';

// jest.mock calls are hoisted above these imports by babel-jest. Every module
// stropheEvents imports gets a factory: the real ones need SQLite, the store
// or Strophe at load time.
jest.mock('react-native-strophe', () => ({
  Strophe: {
    getResourceFromJid: (jid: string) =>
      jid.includes('/') ? jid.slice(jid.indexOf('/') + 1) : null,
  },
}));
jest.mock('../database/messageRepository', () => ({
  getMessageBySenderMsgId: jest.fn(async () => ({ _ID: 42 })),
}));
jest.mock('../database/messageReceiptRepository', () => ({}));
jest.mock('../database/reactionRepository', () => ({}));
jest.mock('../database/contactRepository', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('./receiptStanzas', () => ({}));
jest.mock('./muclight', () => ({}));
jest.mock('../services/identityService', () => ({}));
jest.mock('../services/jewelPoolService', () => ({}));

const ME = '2@jewelchat.net';
const ROOM = '1797-1@muclight.jewelchat.net';
const lookup = jest.mocked(getMessageBySenderMsgId);

describe('resolveReplyParentLocalId', () => {
  beforeEach(() => jest.clearAllMocks());

  it("returns this device's own id for the quoted 1:1 message", async () => {
    const id = await resolveReplyParentLocalId({
      chatRoomJid: '11@jewelchat.net',
      isGroupMsg: false,
      myJid: ME,
      parentSenderMsgId: 'p1',
      parentCreatorJid: '11@jewelchat.net',
    });
    expect(id).toBe(42);
    expect(lookup).toHaveBeenCalledWith('11@jewelchat.net', '11@jewelchat.net', 'p1');
  });

  it('in a group, finds our own quoted message under our bare JID', async () => {
    await resolveReplyParentLocalId({
      chatRoomJid: ROOM,
      isGroupMsg: true,
      myJid: ME,
      parentSenderMsgId: 'p1',
      parentCreatorJid: `${ROOM}/${ME}`,
    });
    expect(lookup).toHaveBeenCalledWith(ROOM, ME, 'p1');
  });

  it("in a group, finds another member's message under their occupant JID", async () => {
    await resolveReplyParentLocalId({
      chatRoomJid: ROOM,
      isGroupMsg: true,
      myJid: ME,
      parentSenderMsgId: 'p1',
      parentCreatorJid: '11@jewelchat.net',
    });
    expect(lookup).toHaveBeenCalledWith(ROOM, `${ROOM}/11@jewelchat.net`, 'p1');
  });

  it('is null when there is nothing quoted or the parent is not stored here', async () => {
    expect(
      await resolveReplyParentLocalId({
        chatRoomJid: ROOM,
        isGroupMsg: true,
        myJid: ME,
        parentSenderMsgId: null,
        parentCreatorJid: null,
      }),
    ).toBeNull();
    lookup.mockResolvedValueOnce(null);
    expect(
      await resolveReplyParentLocalId({
        chatRoomJid: ROOM,
        isGroupMsg: true,
        myJid: ME,
        parentSenderMsgId: 'gone',
        parentCreatorJid: ME,
      }),
    ).toBeNull();
  });
});
