import * as contactRepository from '../database/contactRepository';
import * as groupMemberRepository from '../database/groupMemberRepository';
import { fetchGroupAffiliations, fetchGroupRooms } from '../chatserver/muclight';
import { recordGroupExit } from '../chatserver/groupLeave';
import { refreshStaleGroupRosters, syncGroupRooms } from './chatService';

// Same setup as chatService.resolveSender.test.ts: chatService pulls in the
// whole app, so every module it imports is a factory.
jest.mock('react-native-strophe', () => ({ Strophe: {}, $msg: jest.fn(), $pres: jest.fn() }));
jest.mock('../config/env', () => ({ env: {} }));
jest.mock('@config/env', () => ({ env: {} }));
jest.mock('../chatserver/stropheClient', () => ({}));
jest.mock('../chatserver/stropheEvents', () => ({}));
jest.mock('../chatserver/receiptStanzas', () => ({}));
jest.mock('../chatserver/roster', () => ({}));
jest.mock('../chatserver/messageArchive', () => ({}));
jest.mock('../chatserver/muclight', () => ({
  fetchGroupRooms: jest.fn(),
  fetchGroupAffiliations: jest.fn(),
}));
jest.mock('../chatserver/groupLeave', () => ({ recordGroupExit: jest.fn(async () => true) }));
jest.mock('../database/messageRepository', () => ({
  recomputeLastMessagePreview: jest.fn(async () => undefined),
}));
jest.mock('../database/groupMemberRepository', () => ({
  getGroupJidsWithMembers: jest.fn(async () => new Set()),
  replaceGroupMembers: jest.fn(async () => undefined),
}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('./syncService', () => ({ setSubmittedListener: jest.fn() }));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
jest.mock('../store', () => ({
  store: {
    dispatch: jest.fn(),
    getState: jest.fn(() => ({ chat: {}, auth: { jid: '5@jewelchat.net' } })),
  },
}));
jest.mock('../database/contactRepository', () => ({
  getGroupContacts: jest.fn(),
  upsertContact: jest.fn(async () => undefined),
  updateGroupName: jest.fn(async () => undefined),
  clearGroupLeft: jest.fn(async () => undefined),
  deleteContact: jest.fn(async () => undefined),
  getContactByJid: jest.fn(),
  setGroupVersion: jest.fn(async () => undefined),
  updateGroupAdminFlag: jest.fn(async () => undefined),
}));

const ROOM = 'r1@muclight.jewelchat.net';
const getGroupContacts = contactRepository.getGroupContacts as jest.Mock;
const fetchRooms = fetchGroupRooms as jest.Mock;

describe('syncGroupRooms (reconnect)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('makes a left group writable again when the server lists it (re-added while offline)', async () => {
    fetchRooms.mockResolvedValue([{ jid: ROOM, name: 'Family' }]);
    getGroupContacts.mockResolvedValue([{ JID: ROOM, CONTACT_NAME: 'Family', IS_GROUP_LEFT: 1 }]);

    await syncGroupRooms();

    expect(contactRepository.clearGroupLeft).toHaveBeenCalledWith(ROOM);
    // The existing row is kept, history and all.
    expect(contactRepository.upsertContact).not.toHaveBeenCalled();
    expect(recordGroupExit).not.toHaveBeenCalled();
  });

  it("leaves a group we're still in alone", async () => {
    fetchRooms.mockResolvedValue([{ jid: ROOM, name: 'Family' }]);
    getGroupContacts.mockResolvedValue([{ JID: ROOM, CONTACT_NAME: 'Family', IS_GROUP_LEFT: 0 }]);

    await syncGroupRooms();

    expect(contactRepository.clearGroupLeft).not.toHaveBeenCalled();
    expect(recordGroupExit).not.toHaveBeenCalled();
  });

  it('keeps a group we lost while offline, marked left, instead of deleting it', async () => {
    fetchRooms.mockResolvedValue([]);
    getGroupContacts.mockResolvedValue([{ JID: ROOM, CONTACT_NAME: 'Family', IS_GROUP_LEFT: 0 }]);

    await syncGroupRooms();

    expect(recordGroupExit).toHaveBeenCalledWith(ROOM);
    expect(contactRepository.deleteContact).not.toHaveBeenCalled();
  });

  it('does not record the exit twice for a group already marked left', async () => {
    fetchRooms.mockResolvedValue([]);
    getGroupContacts.mockResolvedValue([{ JID: ROOM, CONTACT_NAME: 'Family', IS_GROUP_LEFT: 1 }]);

    await syncGroupRooms();

    expect(recordGroupExit).not.toHaveBeenCalled();
  });
});

describe('refreshStaleGroupRosters (member lists on connect)', () => {
  const ROOM2 = 'r2@muclight.jewelchat.net';
  const withMembers = groupMemberRepository.getGroupJidsWithMembers as jest.Mock;
  const fetchAffiliations = fetchGroupAffiliations as jest.Mock;
  const getContactByJid = contactRepository.getContactByJid as jest.Mock;

  beforeEach(() => {
    jest.clearAllMocks();
    getContactByJid.mockImplementation(async (jid: string) => ({
      JID: jid,
      IS_GROUP: 1,
      IS_GROUP_LEFT: 0,
      GROUP_VERSION: jid === ROOM ? 'v1' : null,
    }));
  });

  it('downloads nothing when every room has its roster at the listed version', async () => {
    withMembers.mockResolvedValue(new Set([ROOM]));
    await refreshStaleGroupRosters(
      [{ jid: ROOM, version: 'v1' }],
      [{ JID: ROOM, GROUP_VERSION: 'v1' }],
    );
    expect(fetchAffiliations).not.toHaveBeenCalled();
  });

  it('fetches a room whose version moved, sending ours, and stores the new one', async () => {
    withMembers.mockResolvedValue(new Set([ROOM]));
    fetchAffiliations.mockResolvedValue({
      version: 'v2',
      members: [{ jid: '5@jewelchat.net', affiliation: 'owner' }],
    });

    await refreshStaleGroupRosters(
      [{ jid: ROOM, version: 'v2' }],
      [{ JID: ROOM, GROUP_VERSION: 'v1' }],
    );

    expect(fetchAffiliations).toHaveBeenCalledWith(ROOM, 'v1');
    expect(groupMemberRepository.replaceGroupMembers).toHaveBeenCalledWith(ROOM, [
      { memberJid: '5@jewelchat.net', affiliation: 'owner' },
    ]);
    expect(contactRepository.setGroupVersion).toHaveBeenCalledWith(ROOM, 'v2');
  });

  it('fetches the full list for a room with no members stored', async () => {
    withMembers.mockResolvedValue(new Set([ROOM]));
    fetchAffiliations.mockResolvedValue({ version: 'v9', members: [] });

    await refreshStaleGroupRosters(
      [
        { jid: ROOM, version: 'v1' },
        { jid: ROOM2, version: 'v9' },
      ],
      [
        { JID: ROOM, GROUP_VERSION: 'v1' },
        { JID: ROOM2, GROUP_VERSION: null },
      ],
    );

    expect(fetchAffiliations).toHaveBeenCalledTimes(1);
    expect(fetchAffiliations).toHaveBeenCalledWith(ROOM2, null);
  });

  it('keeps the stored roster when the server says it is unchanged', async () => {
    withMembers.mockResolvedValue(new Set([ROOM]));
    fetchAffiliations.mockResolvedValue(null);

    await refreshStaleGroupRosters(
      [{ jid: ROOM, version: 'v2' }],
      [{ JID: ROOM, GROUP_VERSION: 'v1' }],
    );

    expect(groupMemberRepository.replaceGroupMembers).not.toHaveBeenCalled();
    expect(contactRepository.setGroupVersion).not.toHaveBeenCalled();
  });

  it('does not refetch a room listed without a version once its roster is stored', async () => {
    withMembers.mockResolvedValue(new Set([ROOM]));
    await refreshStaleGroupRosters(
      [{ jid: ROOM, version: null }],
      [{ JID: ROOM, GROUP_VERSION: null }],
    );
    expect(fetchAffiliations).not.toHaveBeenCalled();
  });
});
