import * as contactRepository from '../database/contactRepository';
import * as contactLookupApi from '../gameserver/contactLookupApi';
import { resolveSenderIfBare } from './chatService';

// jest.mock calls are hoisted above these imports by babel-jest. chatService
// pulls in the whole app (store, Strophe, media, push): every module it
// imports is replaced by a factory (automocking would still load the real
// modules, which need app config and Strophe at load time).
// Strophe's real JID helper, inlined: the package can't load under jest.
jest.mock('react-native-strophe', () => ({
  Strophe: { getNodeFromJid: (jid: string) => (jid.includes('@') ? jid.split('@')[0] : null) },
  $msg: jest.fn(),
  $pres: jest.fn(),
}));
jest.mock('../config/env', () => ({ env: {} }));
jest.mock('@config/env', () => ({ env: {} }));
jest.mock('../chatserver/stropheClient', () => ({}));
jest.mock('../chatserver/stropheEvents', () => ({}));
jest.mock('../chatserver/receiptStanzas', () => ({}));
jest.mock('../chatserver/roster', () => ({}));
jest.mock('../chatserver/messageArchive', () => ({}));
jest.mock('../chatserver/muclight', () => ({}));
jest.mock('../database/messageRepository', () => ({}));
jest.mock('../database/groupMemberRepository', () => ({}));
jest.mock('@media/mediaUploadService', () => ({}));
jest.mock('./syncService', () => ({ setSubmittedListener: jest.fn() }));
jest.mock('./jewelPoolService', () => ({}));
jest.mock('./timeSyncService', () => ({}));
jest.mock('./pushService', () => ({}));
jest.mock('../store', () => ({ store: { dispatch: jest.fn(), getState: jest.fn(() => ({ chat: {} })) } }));
jest.mock('../database/contactRepository', () => ({
  getContactByJid: jest.fn(),
  upsertContact: jest.fn(async () => undefined),
  mergePhonebookContactIntoJid: jest.fn(async () => undefined),
  setContactNumberIfUnset: jest.fn(async () => undefined),
}));
jest.mock('../gameserver/contactLookupApi', () => ({ downloadContactById: jest.fn() }));

const getContactByJid = contactRepository.getContactByJid as jest.Mock;
const downloadContactById = contactLookupApi.downloadContactById as jest.Mock;
const JID = '5@jewelchat.net';

describe('resolveSenderIfBare', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    downloadContactById.mockResolvedValue({ jewelchatId: 5, phone: 919000000001, name: null, status: '' });
  });

  it('resolves a bare 1:1 sender as soon as the message is stored', async () => {
    getContactByJid.mockResolvedValue({ JID, IS_GROUP: 0, JEWELCHAT_ID: null, CONTACT_NAME: null, PHONEBOOK_CONTACT_NAME: null });
    await resolveSenderIfBare(JID);
    expect(downloadContactById).toHaveBeenCalledWith(5);
    // The phonebook row for that number is folded into the chat's row.
    expect(contactRepository.mergePhonebookContactIntoJid).toHaveBeenCalledWith(JID, 919000000001);
  });

  it('leaves a sender that is already resolved or named alone', async () => {
    for (const row of [
      { JID, IS_GROUP: 0, JEWELCHAT_ID: 5, CONTACT_NAME: null, PHONEBOOK_CONTACT_NAME: null },
      { JID, IS_GROUP: 0, JEWELCHAT_ID: null, CONTACT_NAME: null, PHONEBOOK_CONTACT_NAME: 'E2E Emu' },
      { JID, IS_GROUP: 1, JEWELCHAT_ID: null, CONTACT_NAME: null, PHONEBOOK_CONTACT_NAME: null },
      null,
    ]) {
      getContactByJid.mockResolvedValueOnce(row);
      await resolveSenderIfBare(JID);
    }
    expect(downloadContactById).not.toHaveBeenCalled();
  });
});
