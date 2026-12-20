import * as contactRepository from '../database/contactRepository';
import { fetchGroupRooms } from '../chatserver/muclight';
import { recordGroupExit } from '../chatserver/groupLeave';
import { syncGroupRooms } from './chatService';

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
jest.mock('../chatserver/muclight', () => ({ fetchGroupRooms: jest.fn() }));
jest.mock('../chatserver/groupLeave', () => ({ recordGroupExit: jest.fn(async () => true) }));
jest.mock('../database/messageRepository', () => ({
  recomputeLastMessagePreview: jest.fn(async () => undefined),
}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('./syncService', () => ({ setSubmittedListener: jest.fn() }));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
jest.mock('../store', () => ({ store: { dispatch: jest.fn(), getState: jest.fn(() => ({ chat: {} })) } }));
jest.mock('../database/contactRepository', () => ({
  getGroupContacts: jest.fn(),
  upsertContact: jest.fn(async () => undefined),
  updateGroupName: jest.fn(async () => undefined),
  clearGroupLeft: jest.fn(async () => undefined),
  deleteContact: jest.fn(async () => undefined),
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
