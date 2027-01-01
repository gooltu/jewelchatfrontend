import * as contactRepository from '../database/contactRepository';
import * as groupMemberRepository from '../database/groupMemberRepository';
import { insertSystemMessage } from '../database/messageRepository';
import { recordGroupExit } from './groupLeave';
import { handleGroupAffiliationsNotification } from './stropheEvents';

// Every module stropheEvents imports is a factory: the real ones need
// Strophe, SQLite and the store at load time. parseAffiliationUsers is
// replaced so a test passes the parsed `<user/>` list as the "element".
jest.mock('react-native-strophe', () => ({ Strophe: {} }));
jest.mock('./muclight', () => ({
  parseAffiliationUsers: (xEl: { users: { jid: string; affiliation: string }[] }) => xEl.users,
  readRoomVersions: (xEl: { versions?: { prevVersion: string | null; version: string | null } }) =>
    xEl.versions ?? { prevVersion: null, version: null },
}));
jest.mock('./groupLeave', () => ({ recordGroupExit: jest.fn(async () => true) }));
jest.mock('./receiptStanzas', () => ({}));
jest.mock('./xmlHelpers', () => ({}));
jest.mock('./replyParent', () => ({}));
jest.mock('../services/identityService', () => ({
  resolveGroupMemberDisplayName: jest.fn(async (jid: string) => `name:${jid}`),
}));
jest.mock('../services/jewelPoolService', () => ({}));
jest.mock('../database/messageReceiptRepository', () => ({}));
jest.mock('../database/reactionRepository', () => ({}));
jest.mock('../database/messageRepository', () => ({
  insertSystemMessage: jest.fn(async () => undefined),
  recomputeLastMessagePreview: jest.fn(async () => undefined),
}));
jest.mock('../database/contactRepository', () => ({
  getContactByJid: jest.fn(),
  upsertContact: jest.fn(async () => undefined),
  updateGroupAdminFlag: jest.fn(async () => undefined),
  clearGroupLeft: jest.fn(async () => undefined),
  setGroupVersion: jest.fn(async () => undefined),
  advanceGroupVersion: jest.fn(async () => false),
}));
jest.mock('../database/groupMemberRepository', () => ({
  getGroupMember: jest.fn(),
  upsertGroupMember: jest.fn(async () => undefined),
  removeGroupMember: jest.fn(async () => undefined),
  getGroupMembers: jest.fn(async () => []),
}));

const ME = '5@jewelchat.net';
const PEER = '7@jewelchat.net';
const ROOM = 'r1@muclight.jewelchat.net';

const getContactByJid = contactRepository.getContactByJid as jest.Mock;
const getGroupMember = groupMemberRepository.getGroupMember as jest.Mock;

/** Local GroupMembers rows before the notification: jid -> affiliation. */
function withLocalMembers(members: Record<string, string>) {
  getGroupMember.mockImplementation(async (_room: string, jid: string) =>
    members[jid] ? { MEMBER_JID: jid, AFFILIATION: members[jid] } : null,
  );
}

function notify(users: { jid: string; affiliation: string }[]) {
  const onGroupRosterChanged = jest.fn();
  return handleGroupAffiliationsNotification(ROOM, { users } as unknown as Element, ME, 'st1', {
    onGroupRosterChanged,
  }).then(() => onGroupRosterChanged);
}

function systemTexts(): string[] {
  return (insertSystemMessage as jest.Mock).mock.calls.map(([arg]) => arg.text);
}

describe('re-added to a group we had left (live notification)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('makes the chat writable again and says "You were added to the group"', async () => {
    // Leaving removed us from the local roster; the peer is still there.
    withLocalMembers({ [PEER]: 'owner' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, IS_GROUP_LEFT: 1 });

    const onGroupRosterChanged = await notify([{ jid: ME, affiliation: 'member' }]);

    expect(contactRepository.clearGroupLeft).toHaveBeenCalledWith(ROOM);
    expect(contactRepository.updateGroupAdminFlag).toHaveBeenCalledWith(ROOM, false);
    expect(groupMemberRepository.upsertGroupMember).toHaveBeenCalledWith(ROOM, ME, 'member');
    expect(systemTexts()).toEqual(['You were added to the group']);
    // The row is reused, never recreated.
    expect(contactRepository.upsertContact).not.toHaveBeenCalled();
    expect(onGroupRosterChanged).toHaveBeenCalledWith(ROOM);
  });

  it('restores the admin flag when re-added as owner', async () => {
    withLocalMembers({});
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, IS_GROUP_LEFT: 1 });

    await notify([{ jid: ME, affiliation: 'owner' }]);

    expect(contactRepository.clearGroupLeft).toHaveBeenCalledWith(ROOM);
    expect(contactRepository.updateGroupAdminFlag).toHaveBeenCalledWith(ROOM, true);
  });

  it("leaves a group we're still in alone (a promote is not a rejoin)", async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, IS_GROUP_LEFT: 0 });

    await notify([{ jid: ME, affiliation: 'owner' }]);

    expect(contactRepository.clearGroupLeft).not.toHaveBeenCalled();
    expect(systemTexts()).toEqual(['name:5@jewelchat.net was promoted to owner']);
  });

  it('still names other people who were added', async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, IS_GROUP_LEFT: 0 });

    await notify([{ jid: PEER, affiliation: 'member' }]);

    expect(systemTexts()).toEqual([`name:${PEER} was added to the group`]);
  });
});

describe('a room this device has no row for', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    withLocalMembers({});
    getContactByJid.mockResolvedValue(null);
  });

  it('says "You were added to the group" when we are invited as a member', async () => {
    // Also the case of being re-added after deleting a left group's chat.
    await notify([
      { jid: PEER, affiliation: 'owner' },
      { jid: ME, affiliation: 'member' },
    ]);
    expect(contactRepository.upsertContact).toHaveBeenCalledWith(
      expect.objectContaining({ JID: ROOM, IS_GROUP: 1, IS_GROUP_ADMIN: 0 }),
    );
    expect(systemTexts()).toEqual(['You were added to the group']);
  });

  it('says "Group created" when we are its owner (we created it)', async () => {
    await notify([
      { jid: ME, affiliation: 'owner' },
      { jid: PEER, affiliation: 'member' },
    ]);
    expect(systemTexts()).toEqual(['Group created']);
  });
});

describe('our affiliation becomes none', () => {
  beforeEach(() => jest.clearAllMocks());

  it('records the exit instead of deleting the chat', async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, IS_GROUP_LEFT: 0 });

    await notify([{ jid: ME, affiliation: 'none' }]);

    expect(recordGroupExit).toHaveBeenCalledWith(ROOM, 'st1');
    expect(groupMemberRepository.removeGroupMember).toHaveBeenCalledWith(ROOM, ME);
    expect(systemTexts()).toEqual([]);
  });
});

describe('room version (migration 015)', () => {
  beforeEach(() => jest.clearAllMocks());

  const advance = contactRepository.advanceGroupVersion as jest.Mock;

  function notifyWithVersions(
    users: { jid: string; affiliation: string }[],
    versions: { prevVersion: string | null; version: string | null },
  ) {
    const onGroupRosterStale = jest.fn();
    return handleGroupAffiliationsNotification(
      ROOM,
      { users, versions } as unknown as Element,
      ME,
      'st1',
      { onGroupRosterStale },
    ).then(() => onGroupRosterStale);
  }

  it('moves the stored version forward when the change was made to our roster', async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, GROUP_VERSION: 'v1' });
    advance.mockResolvedValueOnce(true);

    const stale = await notifyWithVersions([{ jid: PEER, affiliation: 'member' }], {
      prevVersion: 'v1',
      version: 'v2',
    });

    expect(advance).toHaveBeenCalledWith(ROOM, 'v1', 'v2');
    expect(contactRepository.setGroupVersion).not.toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
  });

  it('refetches once when we were just added (no prev-version, only our own entry)', async () => {
    const stale = await notifyWithVersions([{ jid: ME, affiliation: 'member' }], {
      prevVersion: null,
      version: 'v7',
    });

    expect(contactRepository.setGroupVersion).toHaveBeenCalledWith(ROOM, null);
    expect(stale).toHaveBeenCalledWith(ROOM);
  });

  it('refetches once when our roster missed a change (prev-version is not ours)', async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, GROUP_VERSION: 'v1' });

    const stale = await notifyWithVersions([{ jid: PEER, affiliation: 'none' }], {
      prevVersion: 'v4',
      version: 'v5',
    });

    expect(stale).toHaveBeenCalledWith(ROOM);
  });

  it('does nothing when we already hold that version', async () => {
    withLocalMembers({ [ME]: 'member' });
    getContactByJid.mockResolvedValue({ JID: ROOM, IS_GROUP: 1, GROUP_VERSION: 'v2' });

    const stale = await notifyWithVersions([{ jid: PEER, affiliation: 'member' }], {
      prevVersion: 'v1',
      version: 'v2',
    });

    expect(advance).not.toHaveBeenCalled();
    expect(stale).not.toHaveBeenCalled();
  });
});
