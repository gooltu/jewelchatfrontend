import { markGroupLeft, updateLastMessagePreview } from '../database/contactRepository';
import { insertSystemMessage } from '../database/messageRepository';
import { MSG_TYPE } from '../types/chat';
import { cancelOwnGroupExit, expectOwnGroupExit, recordGroupExit } from './groupLeave';

jest.mock('../database/contactRepository', () => ({
  markGroupLeft: jest.fn(),
  updateLastMessagePreview: jest.fn(),
}));
jest.mock('../database/messageRepository', () => ({ insertSystemMessage: jest.fn() }));

const ROOM = 'r1@muclight.jewelchat.net';

function lastSystemText(): string {
  const calls = (insertSystemMessage as jest.Mock).mock.calls;
  return calls[calls.length - 1][0].text;
}

describe('recordGroupExit', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (markGroupLeft as jest.Mock).mockResolvedValue(true);
  });

  it('says "You left the group" after our own leave, in the chat and as the preview', async () => {
    expectOwnGroupExit(ROOM, 'left');
    await expect(recordGroupExit(ROOM, 'st1')).resolves.toBe(true);

    expect(markGroupLeft).toHaveBeenCalledWith(ROOM);
    expect(insertSystemMessage).toHaveBeenCalledWith(
      expect.objectContaining({ chatRoomJid: ROOM, senderMsgId: 'sys-exit-st1', text: 'You left the group' }),
    );
    expect(updateLastMessagePreview).toHaveBeenCalledWith(
      ROOM,
      expect.objectContaining({ msgText: 'You left the group', msgType: MSG_TYPE.SYSTEM }),
    );
  });

  it('matches the expectation case-insensitively (server JIDs can differ in case)', async () => {
    expectOwnGroupExit(ROOM.toUpperCase(), 'deleted');
    await recordGroupExit(ROOM);
    expect(lastSystemText()).toBe('You deleted this group');
  });

  it('uses neutral wording when we did not ask to leave (removed, or the room was deleted)', async () => {
    await recordGroupExit(ROOM);
    expect(lastSystemText()).toBe("You're no longer a member of this group");
  });

  it('writes nothing when the group was already marked left (notification and IQ both land)', async () => {
    (markGroupLeft as jest.Mock).mockResolvedValue(false);
    expectOwnGroupExit(ROOM, 'left');
    await expect(recordGroupExit(ROOM)).resolves.toBe(false);
    expect(insertSystemMessage).not.toHaveBeenCalled();
    expect(updateLastMessagePreview).not.toHaveBeenCalled();
  });

  it('forgets a cancelled leave (the IQ failed)', async () => {
    expectOwnGroupExit(ROOM, 'left');
    cancelOwnGroupExit(ROOM);
    await recordGroupExit(ROOM);
    expect(lastSystemText()).toBe("You're no longer a member of this group");
  });
});
